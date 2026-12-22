// Runs the published package on one runtime: HTTP, validation, streams, events, shutdown.
import assert from 'node:assert/strict'
import { createApp, createBus, defineModule, event, memoryBroker, on, route, serve, t } from 'wayux'
import { createClient } from 'wayux/client'

const Added = event('added', { n: t.int() })
const bus = createBus(memoryBroker())
let total = 0
let stopped = 0
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const counter = defineModule('counter', {
  routes: [
    route.post('/add', { body: { n: t.int() }, returns: { n: t.int() } }, async (c) => {
      await bus.publish(Added, c.body, { from: c })
      c.set('set-cookie', 'a=1')
      return { n: c.body.n, secret: 1 }
    }),
    route.get('/count/:n', { params: { n: t.int() } }, async function* (c) {
      for (let i = 0; i < c.params.n; i++) yield i
    }),
    // Bun cuts connections that are quiet for 10 seconds, give or take 4.
    route.get('/quiet', async function* () {
      yield 1
      await sleep(16_000)
      yield 2
    }),
    route.get('/slow', async () => {
      await sleep(16_000)
      return 'done'
    }),
    route.get('/endless', async function* () {
      yield 1
      await sleep(600_000)
    }),
  ],
  stop: () => {
    stopped++
  },
  consumers: [
    on(Added, ({ n }) => {
      total += n
    }),
  ],
})

const app = createApp({ bus, modules: [counter], docs: { title: 'Smoke', version: '1' } })
const server = await serve(app, { port: 0, hostname: '127.0.0.1', signals: false, grace: 500 })
const api = createClient(server.url)

const added = await api['POST /add']({ body: { n: 2 } })
assert.deepEqual(added.data, { n: 2 })
assert.equal((await api['POST /add']({ body: { n: 'x' } })).error.code, 'invalid_request')
const seen = []
for await (const n of (await api['GET /count/:n']({ params: { n: 3 } })).data) seen.push(n)
assert.deepEqual(seen, [0, 1, 2])
assert.equal((await fetch(`${server.url}/openapi.json`)).status, 200)
if (globalThis.Bun) {
  const readQuiet = async () => {
    const got = []
    for await (const n of (await api['GET /quiet']()).data) got.push(n)
    return got
  }
  const [quiet, slow] = await Promise.all([readQuiet(), api['GET /slow']()])
  assert.deepEqual([quiet, slow.data], [[1, 2], 'done'])
}
const endless = (await fetch(`${server.url}/endless`)).body.getReader()
await endless.read()
await server.close()
assert.equal(total, 2)
assert.equal(stopped, 1)
const { Bun, Deno } = globalThis
console.log(Bun?.version ?? Deno?.version.deno ?? process.version)
// The endless route still sleeps.
;(globalThis.process ?? Deno).exit(0)
