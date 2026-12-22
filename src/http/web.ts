import type { Reply, Source } from './context.ts'
import { tooLarge } from './errors.ts'

/** Reads a standard Request. Used by Bun, Deno, Workers and tests. */
export class WebSource implements Source {
  readonly request: Request
  readonly method: string
  readonly target: string
  readonly ip = undefined

  constructor(request: Request) {
    this.request = request
    this.method = request.method
    this.target = targetOf(request.url)
  }

  get signal() {
    return this.request.signal
  }

  header(name: string) {
    return this.request.headers.get(name)
  }

  async bytes(limit: number) {
    const { body, headers } = this.request
    const length = Number(headers.get('content-length'))
    if (length > limit) throw tooLarge(limit)
    if (!length) return body ? readChunks(body, limit) : new Uint8Array()
    // Reading all at once is almost 3 times faster on Bun.
    const bytes = new Uint8Array(await this.request.arrayBuffer())
    if (bytes.length > limit) throw tooLarge(limit)
    return bytes
  }
}

/** Counts while reading, for clients that do not say how much they send. */
async function readChunks(body: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > limit) throw tooLarge(limit)
    chunks.push(chunk)
  }
  return join(chunks, size)
}

/** Cuts the path and query out of a full URL. Much cheaper than `new URL`. */
function targetOf(url: string): string {
  const start = url.indexOf('/', url.indexOf('://') + 3)
  if (start < 0) return '/'
  const hash = url.indexOf('#', start)
  return hash < 0 ? url.slice(start) : url.slice(start, hash)
}

export function join(chunks: readonly Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** These replies must not have a body. */
export const isEmpty = (method: string, status: number) =>
  method === 'HEAD' || status === 204 || status === 304

/** Closes a stream nobody will read. It may be in use or already broken, which is fine here. */
export const discard = (stream: ReadableStream) => void stream.cancel().catch(() => {})

/** Replies that send their body bit by bit. Asking a Response for its `body` is slow on Bun. */
export const streaming = new WeakSet<Response>()

export function toResponse(reply: Reply, method: string): Response {
  const { status, headers } = reply
  let { body } = reply
  if (body && isEmpty(method, status)) {
    if (body instanceof ReadableStream) discard(body)
    body = null
  }
  const response = new Response(body as BodyInit | null, { status, headers: toHeaders(headers) })
  if (body instanceof ReadableStream) streaming.add(response)
  return response
}

function toHeaders(headers: Reply['headers']): HeadersInit {
  const cookies = headers['set-cookie']
  if (!cookies) return headers as Record<string, string>
  const out = new Headers()
  for (const [name, value] of Object.entries(headers)) {
    if (value !== cookies) out.set(name, value as string)
  }
  for (const cookie of cookies) out.append('set-cookie', cookie)
  return out
}
