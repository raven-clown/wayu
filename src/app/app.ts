import { isPromise, type Maybe } from '../base/promise.ts'
import type { Bus } from '../events/bus.ts'
import type { EventInfo } from '../events/event.ts'
import { chain, type Runner } from '../http/chain.ts'
import { compile } from '../http/compile.ts'
import { Context, type Reply, type Source } from '../http/context.ts'
import { Fail, internalError } from '../http/errors.ts'
import type { AnyMiddleware, CodeOf } from '../http/middleware.ts'
import { finish, problemReply } from '../http/reply.ts'
import { flatten, type RouteItem, type RouteOf } from '../http/route.ts'
import type { AnyRoute } from '../http/route-types.ts'
import { Router } from '../http/router.ts'
import { discard, toResponse, WebSource } from '../http/web.ts'
import { createLifecycle, type Readiness } from './lifecycle.ts'
import type { Module } from './module.ts'
import { docRoutes, type OpenApiInfo, openapi } from './openapi.ts'

/** One finished request, for logs and metrics. */
export interface RequestInfo {
  method: string
  /** The pattern, such as `/users/:id`. Undefined when nothing matched. */
  route: string | undefined
  path: string
  status: number
  ms: number
  traceparent: string
}

export interface AppOptions<
  R extends readonly RouteItem[],
  M extends readonly Module<any>[],
  U extends readonly AnyMiddleware[] = readonly AnyMiddleware[],
> {
  readonly routes?: R
  /** Parts of the system with their own routes, event handlers and lifecycle. */
  readonly modules?: M
  /** Needed when a module has consumers. */
  readonly bus?: Bus
  /** Middleware for every request, including ones that match no route. */
  readonly use?: U
  /** Largest accepted body in bytes. Default: 1 MB. */
  readonly bodyLimit?: number
  /** Serves `/openapi.json` and a reference page at `/docs`. */
  readonly docs?: OpenApiInfo | false
  /** Gets unexpected errors. Clients only see a plain 500. Default: console.error. */
  readonly onError?: (error: unknown, source: Context | EventInfo) => void
  /** Called after every request. */
  readonly onRequest?: (info: RequestInfo) => void
}

export interface App<R extends AnyRoute = AnyRoute, Code extends string = string> {
  readonly routes: readonly AnyRoute[]
  /** Standard fetch handler, for Bun, Deno, Workers and tests. */
  readonly fetch: (request: Request) => Maybe<Response>
  /** For runtime adapters. */
  readonly handle: (source: Source) => Maybe<Reply>
  readonly openapi: (info?: OpenApiInfo) => Record<string, unknown>
  /** Starts modules, then event handlers. `serve` does this for you. */
  readonly start: () => Promise<void>
  /** Stops event handlers, then modules in reverse, then the bus. */
  readonly stop: () => Promise<void>
  readonly ready: () => Promise<Readiness>
  /** @internal */ readonly _watch: Watch
  /** @internal Reports a reply that could not be sent and gives the plain 500 to send instead. */
  readonly _unsendable: (error: unknown, source: Source, refused: Reply) => Reply
  // Never set. They only carry types to the client.
  readonly _route?: R
  readonly _code?: Code
}

/** Hooks that `serve` adds for metrics. */
interface Watch {
  request: ((info: RequestInfo) => void)[]
  event: ((event: string, consumer: string, result: string) => void)[]
}

type ModuleRoutes<M> = M extends Module<infer R> ? R : never

const ONE_MEGABYTE = 1_048_576

export function createApp<
  const R extends readonly RouteItem[] = [],
  const M extends readonly Module<any>[] = [],
  const U extends readonly AnyMiddleware[] = [],
>(
  options: AppOptions<R, M, U>,
): App<RouteOf<R[number]> | ModuleRoutes<M[number]>, CodeOf<U[number]>> {
  const { bus, bodyLimit = ONE_MEGABYTE, docs, onRequest } = options
  const onError = options.onError ?? ((error: unknown) => console.error(error))
  const use: readonly AnyMiddleware[] = options.use ?? []
  // A broken error hook must not break the reply.
  const report = (error: unknown, source: Context | EventInfo) => {
    try {
      onError(error, source)
    } catch {}
  }
  const modules: readonly Module[] = options.modules ?? []
  const routes = [...flatten(options.routes ?? []), ...modules.flatMap(taggedRoutes)]
  const watch: Watch = { request: onRequest ? [onRequest] : [], event: [] }
  const lifecycle = createLifecycle(modules, bus, {
    onError: report,
    onResult(...result) {
      for (const hook of watch.event) hook(...result)
    },
  })

  const all = docs ? [...routes, ...docRoutes(routes, docs)] : routes
  const findRunner = createFinder(all, use, (r) => compile(r, use, bodyLimit, report))

  const respond = (c: Context): Maybe<Reply> => {
    try {
      const values: string[] = []
      const reply = findRunner(c, values)(c, values)
      const done = isPromise(reply) ? reply.then((r) => finish(c, r)) : finish(c, reply)
      return isPromise(done) ? done.catch((error) => recover(c, error)) : done
    } catch (error) {
      return recover(c, error)
    }
  }

  const recover = (c: Context, error: unknown): Maybe<Reply> => {
    if (!(error instanceof Fail)) report(error, c)
    const fail = error instanceof Fail ? error : internalError()
    if (c._headers) dropAnswerHeaders(c._headers, fail)
    // `finish` forgets its hooks, so a failing hook gets here once at most.
    try {
      const done = finish(c, problemReply(fail))
      return isPromise(done) ? done.catch((e) => recover(c, e)) : done
    } catch (e) {
      return recover(c, e)
    }
  }

  const handle = (source: Source): Maybe<Reply> => {
    const c = new Context(source)
    if (!watch.request.length) return respond(c)
    const start = performance.now()
    const done = (reply: Reply) => {
      tell(watch.request, c, reply.status, performance.now() - start)
      return reply
    }
    const reply = respond(c)
    return isPromise(reply) ? reply.then(done) : done(reply)
  }

  // A reply the runtime refuses, such as a status of 99 or a header an after hook broke.
  const unsendable = (error: unknown, source: Source, { body }: Reply): Reply => {
    if (body instanceof ReadableStream) discard(body)
    report(error, new Context(source))
    return problemReply(internalError())
  }

  return {
    routes,
    handle,
    fetch(request) {
      const source = new WebSource(request)
      const send = (reply: Reply) => {
        try {
          return toResponse(reply, request.method)
        } catch (error) {
          return toResponse(unsendable(error, source, reply), request.method)
        }
      }
      const reply = handle(source)
      return isPromise(reply) ? reply.then(send) : send(reply)
    },
    _unsendable: unsendable,
    openapi: (info) => openapi(routes, info ?? (docs || undefined)),
    ...lifecycle,
    _watch: watch,
  }
}

const ANSWER_HEADERS = [
  'content-type',
  'content-length',
  'content-encoding',
  'content-disposition',
  'content-language',
  'content-range',
  'etag',
  'last-modified',
  'expires',
]

/** These described the answer that failed, not the error sent in its place. */
function dropAnswerHeaders(headers: Reply['headers'], { status }: Fail) {
  const range = headers['content-range']
  for (const name of ANSWER_HEADERS) delete headers[name]
  // A 416 uses it to say how long the whole thing is.
  if (range && status === 416) headers['content-range'] = range
  // A declared error may be cached on purpose. A crash never is.
  if (status === 500 && headers['cache-control']) headers['cache-control'] = 'no-store'
}

/** Groups a module's routes under its name in the docs. */
const taggedRoutes = (m: Module): AnyRoute[] =>
  flatten(m.routes).map((r) => ({ ...r, options: { tags: [m.name], ...r.options } }))

function tell(hooks: Watch['request'], c: Context, status: number, ms: number) {
  const { method, route, path, traceparent } = c
  for (const hook of hooks) {
    try {
      hook({ method, route, path, status, ms, traceparent })
    } catch {}
  }
}

/** Compiles every route once and returns the function that picks one per request. */
function createFinder(
  routes: readonly AnyRoute[],
  use: readonly AnyMiddleware[],
  build: (route: AnyRoute) => Runner,
) {
  const router = new Router<Map<string, Runner>>()
  for (const r of routes) {
    const methods = router.add(r.path, () => new Map())
    if (methods.has(r.method)) throw new Error(`${r.method} ${r.path} is defined twice`)
    methods.set(r.method, build(r))
  }
  const notFound = chain(use, () => {
    throw new Fail('not_found', 404)
  })
  const notAllowed = chain(use, (c) => {
    const methods = [...router.find(c.path, [])!.keys()]
    c.set('allow', (methods.includes('GET') ? ['HEAD', ...methods] : methods).join(', '))
    throw new Fail('method_not_allowed', 405)
  })
  return (c: Context, values: string[]): Runner => {
    const methods = router.find(c.path, values)
    if (!methods) return notFound
    const { method } = c
    return methods.get(method === 'HEAD' ? 'GET' : method) ?? notAllowed
  }
}
