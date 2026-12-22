import type { App } from '../app/app.ts'
import { isPromise, type Maybe } from '../base/promise.ts'
import { streaming } from '../http/web.ts'
import type { Listener } from './listener.ts'

// The first 1.1 versions have no such limit, and no `timeout` either.
const BUN_IDLE_SECONDS = 10

/**
 * Bun drops a connection that is quiet for 10 seconds, even while a handler or a stream works.
 * This turns that off until the reply is done, so connections nobody uses are still closed.
 */
function patient(fetch: App['fetch']) {
  return (request: Request, server: any): Maybe<Response> => {
    const response = fetch(request)
    if (!isPromise(response)) {
      if (streaming.has(response)) server.timeout?.(request, 0)
      return response
    }
    server.timeout?.(request, 0)
    return response.then((done) => {
      if (!streaming.has(done)) server.timeout?.(request, BUN_IDLE_SECONDS)
      return done
    })
  }
}

/** Opens a port on Node, Bun or Deno. */
export async function listen(app: App<any>, port: number, hostname?: string): Promise<Listener> {
  const { Bun, Deno } = globalThis as any
  if (!Bun && !Deno) return (await import('./node.ts')).listenOnNode(app, port, hostname)

  const where = { port, ...(hostname && { hostname }) }
  const fetchAndClose = async (request: Request) => {
    const response = await app.fetch(request)
    response.headers.set('connection', 'close')
    return response
  }
  if (Bun) {
    const server = Bun.serve({ ...where, fetch: patient(app.fetch) })
    return {
      port: server.port,
      drain: () => server.reload({ fetch: patient(fetchAndClose) }),
      close: () => server.stop(),
      cut: () => server.stop(true),
    }
  }
  let isDraining = false
  const fetch = (request: Request) => (isDraining ? fetchAndClose(request) : app.fetch(request))
  const server = Deno.serve({ ...where, onListen() {} }, fetch)
  return {
    port: server.addr.port,
    drain() {
      isDraining = true
    },
    close: () => server.shutdown(),
    // Deno cannot cut a connection once `shutdown` has begun.
    cut() {},
  }
}
