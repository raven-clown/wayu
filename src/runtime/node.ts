import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { Readable } from 'node:stream'
import type { App } from '../app/app.ts'
import { isPromise } from '../base/promise.ts'
import type { Reply, Source } from '../http/context.ts'
import { Fail, tooLarge } from '../http/errors.ts'
import { problemReply } from '../http/reply.ts'
import { discard, isEmpty, join } from '../http/web.ts'
import type { Listener } from './listener.ts'

const HOST = /^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d{0,5})?$/i
const ALREADY_READ =
  'The request body was already read. Use toNodeHandler before body parsers such as express.json()'
const cutShort = () => new Fail('invalid_request', 400, 'The body was cut short')

// Reads Node's own objects. Building a Request for every call is far slower.
class NodeSource implements Source {
  readonly #in: IncomingMessage
  readonly #out: ServerResponse
  #request: Request | undefined
  #abort: AbortController | undefined

  readonly target: string

  constructor(input: IncomingMessage, output: ServerResponse, target: string) {
    this.#in = input
    this.#out = output
    this.target = target
  }

  get method() {
    return this.#in.method!
  }

  get ip() {
    return this.#in.socket.remoteAddress
  }

  get signal() {
    if (this.#abort) return this.#abort.signal
    const abort = new AbortController()
    const out = this.#out
    const abortIfCut = () => {
      if (!out.writableFinished) abort.abort()
    }
    if (out.destroyed) abortIfCut()
    else out.once('close', abortIfCut)
    this.#abort = abort
    return abort.signal
  }

  get request() {
    this.#request ??= this.#buildRequest()
    return this.#request
  }

  header(name: string) {
    const value = this.#in.headers[name.toLowerCase()]
    if (value === undefined) return null
    return Array.isArray(value) ? value.join(', ') : value
  }

  bytes(limit: number) {
    const input = this.#in
    if (Number(input.headers['content-length']) > limit) return Promise.reject(tooLarge(limit))
    // None of the events below would come any more.
    if (input.readableEnded) return Promise.reject(new Error(ALREADY_READ))
    if (input.destroyed) return Promise.reject(cutShort())
    return new Promise<Uint8Array>((resolve, reject) => {
      const chunks: Uint8Array[] = []
      let size = 0
      const onData = (chunk: Uint8Array) => {
        size += chunk.length
        if (size <= limit) return void chunks.push(chunk)
        input.off('data', onData).pause()
        reject(tooLarge(limit))
      }
      input.on('data', onData)
      input.once('end', () => resolve(join(chunks, size)))
      input.once('error', () => reject(cutShort()))
    })
  }

  #buildRequest(): Request {
    const headers = new Headers()
    const raw = this.#in.rawHeaders
    for (let i = 0; i < raw.length; i += 2) headers.append(raw[i]!, raw[i + 1]!)
    const hasBody = this.method !== 'GET' && this.method !== 'HEAD'
    const host = this.#in.headers.host || 'localhost'
    // Anything else could move the path, so the URL would not be the one that was routed.
    const isHost = HOST.test(host) && URL.canParse(`http://${host}`)
    if (!isHost) throw new Fail('invalid_request', 400, 'The Host header is not valid')
    return new Request(`http://${host}${this.target}`, {
      method: this.method,
      headers,
      signal: this.signal,
      ...(hasBody && { body: Readable.toWeb(this.#in), duplex: 'half' }),
    } as RequestInit)
  }
}

function send(reply: Reply, input: IncomingMessage, out: ServerResponse, isDraining: boolean) {
  const { status, headers } = reply
  const body = isEmpty(input.method!, status) ? null : reply.body
  if (isDraining || hasUnreadBody(input)) headers.connection = 'close'

  if (reply.body instanceof ReadableStream) {
    // A Response can be sent once. Checked before the head goes out, so it can still be a 500.
    if (body && reply.body.locked) throw new TypeError('The body of this reply was already used')
    out.writeHead(status, headers)
    if (body) return void pipe(reply.body, out)
    discard(reply.body)
    return void out.end()
  }
  if (status !== 204 && status !== 304) {
    headers['content-length'] = String(reply.body ? Buffer.byteLength(reply.body) : 0)
  }
  out.writeHead(status, headers)
  out.end(body)
}

/** What is left of a body would be read as the next request. */
function hasUnreadBody(input: IncomingMessage): boolean {
  if (input.complete) return false
  const { 'content-length': length, 'transfer-encoding': encoding } = input.headers
  return encoding !== undefined || Number(length) > 0
}

async function pipe(body: ReadableStream<Uint8Array>, out: ServerResponse) {
  const reader = body.getReader()
  const cancel = () => void reader.cancel().catch(() => {})
  out.once('close', cancel)
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!out.write(value)) await writable(out)
    }
    out.off('close', cancel)
    out.end()
  } catch {
    out.destroy()
  }
}

/** Waits until a slow client has caught up, or is gone. */
function writable(out: ServerResponse): Promise<void> {
  if (out.destroyed) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      out.off('drain', done)
      out.off('close', done)
      resolve()
    }
    out.once('drain', done)
    out.once('close', done)
  })
}

/** Path and query of a request line. Null when Node let through a target that is no URL. */
function targetOf(url: string): string | null {
  if (url.startsWith('/')) return url
  try {
    const { pathname, search } = new URL(url, 'http://localhost') // "http://host/path" or "*"
    return pathname + search
  } catch {
    return null
  }
}

const BAD_TARGET = new Fail('invalid_request', 400, 'The request target is not valid')

/** For use inside an existing Node server, Express or Fastify. */
export const toNodeHandler =
  (app: App<any>, isDraining = () => false) =>
  (input: IncomingMessage, out: ServerResponse): void => {
    const target = targetOf(input.url!)
    if (target === null) return void send(problemReply(BAD_TARGET), input, out, true)
    const source = new NodeSource(input, out, target)
    // Node refuses some replies, such as a status of 99. That must not stop the process.
    const deliver = (reply: Reply) => {
      try {
        send(reply, input, out, isDraining())
      } catch (error) {
        const instead = app._unsendable(error, source, reply)
        if (out.headersSent) return void out.destroy()
        // Inside Express, Node may have kept part of the reply it refused.
        for (const name of Object.keys(reply.headers)) out.removeHeader(name)
        out.statusMessage = ''
        send(instead, input, out, isDraining())
      }
    }
    const reply = app.handle(source)
    if (isPromise(reply)) reply.then(deliver).catch(() => out.destroy())
    else deliver(reply)
  }

export function listenOnNode(app: App<any>, port: number, hostname?: string): Promise<Listener> {
  let isDraining = false
  const server = createServer(toNodeHandler(app, () => isDraining))
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })

  const drain = () => {
    isDraining = true
  }
  const close = () =>
    new Promise<void>((resolve) => {
      drain()
      // Connections that become idle later have to be closed too.
      const sweep = setInterval(() => server.closeIdleConnections(), 50)
      // `fetch` opens spare connections and never uses them. Node would wait for those.
      for (const socket of sockets) if (!socket.bytesRead) socket.destroy()
      server.close(() => {
        clearInterval(sweep)
        resolve()
      })
    })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, hostname, () => {
      const { port } = server.address() as AddressInfo
      resolve({ port, drain, close, cut: () => server.closeAllConnections() })
    })
  })
}
