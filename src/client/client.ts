import type { App } from '../app/app.ts'
import type { AnyRoute, BuiltinCode, Route } from '../http/route-types.ts'
import { createSender } from './send.ts'
import type { CallOptions, ClientCode, ClientOptions, Result } from './types.ts'

export { StreamError } from './stream.ts'
export type { CallOptions, ClientOptions, Result } from './types.ts'

type Args<I> = {} extends I ? [input?: I & CallOptions] : [input: I & CallOptions]
type Call<R, AppCode extends string> =
  R extends Route<any, any, infer Input, infer Output, infer Code>
    ? (...args: Args<Input>) => Promise<Result<Output, Code | AppCode | BuiltinCode | ClientCode>>
    : never

/**
 * One function per route, named like the route: `api['GET /users/:id']({ params })`.
 * A property lookup costs the type checker the same with 10 routes or 1,000.
 */
export type Client<R extends AnyRoute, AppCode extends string = never> = {
  readonly [X in R as `${X['method']} ${X['path']}`]: Call<X, AppCode>
}

type RoutesOf<A> = A extends App<infer R> ? R : never
// Codes of the middleware in `createApp({ use })`. A plain `App<R>` does not name them.
type CodesOf<A> = A extends App<any, infer Code> ? (string extends Code ? never : Code) : never

/**
 * `createClient<typeof app>('https://api.example.com')` in a browser.
 * `createClient(app)` in tests, which needs no network.
 */
export function createClient<A extends App<any>>(
  target: string | A,
  options: ClientOptions = {},
): Client<RoutesOf<A>, CodesOf<A>> {
  const isUrl = typeof target === 'string'
  const base = isUrl ? target.replace(/\/$/, '') : 'http://app.local'
  const fetcher = options.fetch ?? (isUrl ? (request: Request) => fetch(request) : target.fetch)
  const send = createSender(base, fetcher, options)

  const calls = new Map<string, (input?: any) => unknown>()
  const get = (_: object, key: string | symbol) => {
    // Other names, such as "then", must be undefined or `await api` would break.
    if (typeof key !== 'string' || !key.includes(' ')) return undefined
    let call = calls.get(key)
    if (!call) {
      const [method, path] = key.split(' ') as [string, string]
      call = (input = {}) => send(method, path, input)
      calls.set(key, call)
    }
    return call
  }
  return new Proxy({}, { get }) as any
}
