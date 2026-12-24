import { type Maybe, sleep } from '../base/promise.ts'
import { nextSpan } from '../base/trace.ts'
import type { Problem } from '../http/errors.ts'
import { readEvents } from './stream.ts'
import type { CallOptions, ClientCode, ClientOptions, Result } from './types.ts'

interface Input extends CallOptions {
  params?: Record<string, unknown>
  query?: Record<string, unknown>
  body?: unknown
}
type Fetcher = (request: Request) => Maybe<Response>

const FIRST_RETRY_DELAY = 50
// Sending these twice could do the work twice.
const UNSAFE_TO_REPEAT = ['POST', 'PATCH']
const WORTH_RETRYING = [502, 503, 504]

export function createSender(base: string, fetcher: Fetcher, options: ClientOptions) {
  const { timeout = 30_000, retries = 0 } = options

  return async (method: string, path: string, input: Input): Promise<Result<any, any>> => {
    const late = new AbortController()
    const reason = new Error(`No answer within ${timeout} ms`)
    const timer = setTimeout(() => late.abort(reason), timeout)
    try {
      const signal = anySignal([late.signal, input.signal, input.from?.signal])
      const makeRequest = await prepareRequest(base, method, path, input, options, signal)
      const tries = UNSAFE_TO_REPEAT.includes(method) ? 1 : 1 + retries
      const response = await sendWithRetries(() => fetcher(makeRequest()), signal, tries)
      return await readResult(response, signal)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { data: null, error: problem('network', 0, detail), status: 0, headers: new Headers() }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** Returns a function, because a copy of a request can lose its body between two tries. */
async function prepareRequest(
  base: string,
  method: string,
  path: string,
  input: Input,
  options: ClientOptions,
  signal: AbortSignal,
): Promise<() => Request> {
  const shared = typeof options.headers === 'function' ? await options.headers() : options.headers
  const headers = new Headers({ ...shared })
  for (const [name, value] of Object.entries(input.headers ?? {})) headers.set(name, value)
  if (input.from && !headers.has('traceparent')) {
    headers.set('traceparent', nextSpan(input.from.traceparent))
  }
  const isForm = input.body instanceof FormData || input.body instanceof URLSearchParams
  const isJson = input.body !== undefined && !isForm
  if (isJson) headers.set('content-type', 'application/json')
  const body = isJson ? JSON.stringify(input.body) : ((input.body as BodyInit | undefined) ?? null)
  const url = base + fillPath(path, input.params) + toSearch(input.query)
  const make = () => new Request(url, { method, headers, body, signal })
  // Made before the first try, because trying again cannot fix a wrong URL.
  let first: Request | undefined = make()
  return () => {
    const request = first ?? make()
    first = undefined
    return request
  }
}

async function sendWithRetries(send: () => Maybe<Response>, signal: AbortSignal, tries: number) {
  for (let attempt = 1; ; attempt++) {
    const isLast = attempt >= tries
    try {
      // Checked before the call, so a cancelled request never reaches the handler.
      signal.throwIfAborted()
      const response = await orAbort(send(), signal)
      if (isLast || !WORTH_RETRYING.includes(response.status)) return response
      await response.body?.cancel()
    } catch (error) {
      if (isLast || signal.aborted) throw error
    }
    await orAbort(sleep(FIRST_RETRY_DELAY * 2 ** (attempt - 1) * (0.5 + Math.random())), signal)
  }
}

async function readResult(response: Response, signal: AbortSignal): Promise<Result<any, any>> {
  const { status, headers, ok } = response
  const type = headers.get('content-type') ?? ''
  try {
    if (ok)
      return {
        data: await orAbort(readData(response, type, signal), signal),
        error: null,
        status,
        headers,
      }
    const text = await orAbort(response.text(), signal)
    const error = type.includes('json') ? JSON.parse(text) : null
    if (error?.code) return { data: null, error, status, headers }
    return {
      data: null,
      error: problem('bad_response', status, text.slice(0, 200)),
      status,
      headers,
    }
  } catch (error) {
    // The body was not bad. It never came.
    if (signal.aborted) throw signal.reason
    // The status of a failed call still says something, so that one is kept.
    if (ok && (error as Error)?.name !== 'SyntaxError') throw error
    return { data: null, error: problem('bad_response', status, String(error)), status, headers }
  }
}

function readData(response: Response, type: string, signal: AbortSignal): unknown {
  if (type.startsWith('text/event-stream')) return readEvents(response, signal)
  if (type.includes('json')) return response.json()
  return response.status === 204 ? undefined : response.text()
}

const problem = (code: ClientCode, status: number, detail: string): Problem => ({
  type: 'about:blank',
  title: code === 'network' ? 'Network error' : 'Bad response',
  status,
  code,
  detail,
})

function fillPath(path: string, params: Record<string, unknown> = {}): string {
  return path.replace(/:([^/]+)|\*/g, (_, name: string = '*') => {
    const value = String(params[name] ?? '')
    if (!value) throw new TypeError(`Missing path param "${name}"`)
    // A wildcard keeps its slashes.
    const segments = name === '*' ? value.split('/') : [value]
    return segments.map((segment) => toSegment(name, segment)).join('/')
  })
}

// URLs drop "." and ".." even when encoded, so a request would reach another route.
function toSegment(name: string, value: string): string {
  if (value === '.' || value === '..') {
    throw new TypeError(`Path param "${name}" cannot be "." or ".."`)
  }
  return encodeURIComponent(value)
}

function toSearch(query: Record<string, unknown> = {}): string {
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) out.append(key, String(item))
    }
  }
  const text = out.toString()
  return text && `?${text}`
}

const anySignal = (signals: (AbortSignal | undefined)[]) =>
  AbortSignal.any(signals.filter((s) => s !== undefined))

/** A call inside the process has no connection to cut, so this stops waiting instead. */
function orAbort<T>(work: Maybe<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    // Always watched, or work that fails after an abort would be an unhandled rejection.
    Promise.resolve(work)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', stop))
  })
}
