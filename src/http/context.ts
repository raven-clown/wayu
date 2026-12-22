import type { Maybe } from '../base/promise.ts'
import { nextSpan } from '../base/trace.ts'
import { type ErrorMap, Fail } from './errors.ts'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type HeaderValue = string | string[]

/** The response before it is sent. `after` hooks may change any part of it. */
export interface Reply {
  status: number
  headers: Record<string, HeaderValue>
  body: string | Uint8Array | ReadableStream<Uint8Array> | null
}

export type AfterHook = (reply: Reply) => Maybe<void>

/** What a runtime adapter has to provide. */
export interface Source {
  readonly method: string
  /** Path and query string, such as `/users/1?full=true`. */
  readonly target: string
  readonly request: Request
  readonly signal: AbortSignal
  readonly ip: string | undefined
  header(name: string): string | null
  bytes(limit: number): Promise<Uint8Array>
}

const NO_ERRORS: ErrorMap = {}
/** Line breaks would start a new header. Text above U+00FF has no bytes in a header. */
const UNSENDABLE = /[^\t\x20-\x7e\x80-\xff]/

// Every field is set up front, so V8 keeps one fast shape for all requests.
export class Context {
  /** Status of a successful response. */
  status = 200
  params: any = undefined
  query: any = undefined
  body: any = undefined
  /** The matched pattern, such as `/users/:id`. */
  route: string | undefined = undefined
  readonly path: string
  /** Raw query string without the `?`. */
  readonly search: string
  /** @internal */ _source: Source
  /** @internal */ _errors: ErrorMap = NO_ERRORS
  /** @internal */ _headers: Record<string, HeaderValue> | null = null
  /** @internal */ _after: AfterHook[] | null = null
  /** @internal */ _trace: string | undefined = undefined

  constructor(source: Source) {
    const { target } = source
    const mark = target.indexOf('?')
    this._source = source
    this.path = mark < 0 ? target : target.slice(0, mark)
    this.search = mark < 0 ? '' : target.slice(mark + 1)
  }

  get method(): string {
    return this._source.method
  }

  /** The standard Request, built only if you ask for it. */
  get req(): Request {
    return this._source.request
  }

  /** Aborts when the client goes away. */
  get signal(): AbortSignal {
    return this._source.signal
  }

  get ip(): string | undefined {
    return this._source.ip
  }

  /** W3C trace context. Continues the caller's trace when there is one. */
  get traceparent(): string {
    this._trace ??= nextSpan(this._source.header('traceparent'))
    return this._trace
  }

  /** Reads a request header. */
  header(name: string): string | null {
    return this._source.header(name)
  }

  /** Sets a response header. `set-cookie` adds up instead of replacing. */
  set(name: string, value: string): void {
    // Thrown here, inside the handler, so it becomes a plain 500 and reaches onError.
    if (UNSENDABLE.test(value))
      throw new TypeError(`Header "${name}" has a value that cannot be sent`)
    this._headers ??= {}
    const key = name.toLowerCase()
    if (key !== 'set-cookie') this._headers[key] = value
    else this._headers[key] = [...(this._headers[key] ?? []), value]
  }

  /** Runs when the reply is ready, errors included. The last one added runs first. */
  after(hook: AfterHook): void {
    this._after ??= []
    this._after.push(hook)
  }

  /** Creates a declared error: `throw c.fail('not_found')`. */
  fail(code: string, detail?: string): Fail {
    const status = this._errors[code]
    if (!status) throw new TypeError(`Error code "${code}" is not declared in "errors"`)
    return new Fail(code, status, detail)
  }
}

const sample = new Context({ target: '/' } as Source)
/** Names a middleware may not replace. */
export const RESERVED: ReadonlySet<string> = new Set([
  '__proto__',
  ...Object.keys(sample),
  ...Object.getOwnPropertyNames(Context.prototype),
])
