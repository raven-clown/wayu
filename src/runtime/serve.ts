import type { App } from '../app/app.ts'
import { sleep } from '../base/promise.ts'
import { createAdmin, type State } from './admin.ts'
import { listen } from './listen.ts'
import type { Listener } from './listener.ts'

export interface ServeOptions {
  /** Default: 3000. */
  port?: number
  hostname?: string
  /** A second port with `/livez`, `/readyz` and `/metrics`. */
  admin?: number | { port: number; hostname?: string }
  /** Time to keep serving after SIGTERM, in ms. Default: 5,000 in Kubernetes, else 0. */
  drain?: number
  /** Longest wait for running requests after that, in ms. Then they are cut. Default: 20,000. */
  grace?: number
  /** Shut down on SIGTERM and SIGINT, then exit. Default: true. */
  signals?: boolean
}

export interface Running {
  port: number
  url: string
  /** Finishes running requests, for `grace` at most, then stops consumers and modules. */
  close(): Promise<void>
}

// Modules still get to stop after open streams used up the whole grace time.
const TIME_TO_STOP = 3_000
const ADMIN_GRACE = 500
// `setTimeout` runs at once when the time is longer, such as Infinity.
const LONGEST_TIMER = 2 ** 31 - 1

// Load balancers need a moment to notice that this instance is going away.
const defaultDrain = () => ((globalThis as any).process?.env?.KUBERNETES_SERVICE_HOST ? 5_000 : 0)

/** Starts the app on Node, Bun or Deno. On Workers, export the app itself. */
export async function serve(app: App<any>, options: ServeOptions = {}): Promise<Running> {
  const { port = 3000, hostname, drain = defaultDrain(), grace = 20_000, signals = true } = options
  let state: State = 'starting'
  // Opens first, so probes get an answer while modules start.
  const admin = await listenAdmin(app, options.admin, () => state)
  const server = await startApp(app, port, hostname, admin)
  state = 'up'

  let closing: Promise<void> | undefined
  const close = (wait: number) => {
    closing ??= (async () => {
      state = 'stopping'
      server.drain()
      if (wait) await sleep(wait)
      await closeWithin(server, grace)
      await app.stop()
      if (admin) await closeWithin(admin, ADMIN_GRACE)
    })().finally(ignoreSignals)
    return closing
  }
  const ignoreSignals = signals
    ? exitOnSignal(() => close(drain), drain + grace + TIME_TO_STOP)
    : undefined
  // An IPv6 address needs brackets in a URL.
  const isBare = hostname?.includes(':') && !hostname.startsWith('[')
  const host = isBare ? `[${hostname}]` : (hostname ?? 'localhost')
  return {
    port: server.port,
    url: `http://${host}:${server.port}`,
    close: () => close(0),
  }
}

/** A stream can stay open for days, and a slow client can hold a request open just as long. */
async function closeWithin(listener: Listener, limit: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(
      () => {
        listener.cut()
        resolve()
      },
      Math.min(limit, LONGEST_TIMER),
    )
  })
  await Promise.race([listener.close(), late])
  clearTimeout(timer)
}

async function listenAdmin(
  app: App<any>,
  option: ServeOptions['admin'],
  getState: () => State,
): Promise<Listener | undefined> {
  if (option === undefined) return
  const { port, hostname } = typeof option === 'number' ? { port: option } : option
  return listen(createAdmin(app, getState), port, hostname)
}

async function startApp(
  app: App<any>,
  port: number,
  hostname: string | undefined,
  admin: Listener | undefined,
): Promise<Listener> {
  try {
    await app.start()
    return await listen(app, port, hostname)
  } catch (error) {
    await app.stop().catch(() => {})
    if (admin) await closeWithin(admin, ADMIN_GRACE)
    throw error
  }
}

/** Returns a function that stops listening, so a closed server leaves nothing behind. */
function exitOnSignal(close: () => Promise<void>, limit: number) {
  const { process } = globalThis as any
  if (!process?.on) return
  const fail = (reason: unknown) => {
    console.error(reason)
    process.exit(1)
  }
  const quit = () => {
    const giveUp = () => fail(`Work was still running after ${limit} ms`)
    setTimeout(giveUp, Math.min(limit, LONGEST_TIMER)).unref()
    close().then(() => process.exit(0), fail)
  }
  process.once('SIGTERM', quit)
  process.once('SIGINT', quit)
  return () => {
    process.off('SIGTERM', quit)
    process.off('SIGINT', quit)
  }
}
