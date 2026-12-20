import type { Maybe } from '../base/promise.ts'
import type { Problem } from '../http/errors.ts'

/** Codes the client adds when no usable answer came back. */
export type ClientCode = 'network' | 'bad_response'

export type Result<T, Code extends string> =
  | { data: T; error: null; status: number; headers: Headers }
  | { data: null; error: Problem<Code>; status: number; headers: Headers }

export interface CallOptions {
  headers?: Record<string, string>
  signal?: AbortSignal
  /** The request or event this call belongs to. Passes on its trace and its abort. */
  from?: { readonly traceparent: string; readonly signal?: AbortSignal }
}

export interface ClientOptions {
  headers?: Record<string, string> | (() => Maybe<Record<string, string>>)
  fetch?: (request: Request) => Maybe<Response>
  /** Longest wait for an answer over all tries, in ms. Default: 30,000. */
  timeout?: number
  /** Extra tries after a lost connection, 502, 503 or 504. Never for POST and PATCH. Default: 0. */
  retries?: number
}
