import type { App } from '../app/app.ts'
import { isPromise, type Maybe } from '../base/promise.ts'
import { streaming } from '../http/web.ts'
import type { Listener } from './listener.ts'

// In seconds. The first is what Bun does by itself, the second is the most it allows.
const BUN_IDLE = 10
const BUN_WORKING = 255

/**
 * Bun drops a connection that is quiet for 10 seconds, even while a handler or a stream works.
 * Never without any limit, or a client that stops halfway would keep its connection forever.
 */
function patient(fetch: App['fetch']) {
  return (request: Request, server: any): Maybe<Response> => {
    // The first 1.1 versions have no such limit, and no `timeout` either.
    const allow = (seconds: number) => server.timeout?.(request, seconds)
    const response = fetch(request)
    if (!isPromise(response)) {
      if (streaming.has(response)) allow(BUN_WORKING)
      return response
    }
    allow(BUN_WORKING)
    return response.then((done) => {
      if (!streaming.has(done)) allow(BUN_IDLE)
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
      // Bun before 1.4 ignores this after `stop()`. The limit above ends those connections.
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
