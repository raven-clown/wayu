// Runs the published package on one runtime: HTTP, validation, streams, events, shutdown.
import assert from 'node:assert/strict'
import {
  createApp,
  createBus,
  defineModule,
  event,
  memoryBroker,
  on,
  route,
  serve,
  t,
} from 'wayujs'
import { createClient } from 'wayujs/client'

const Added = event('added', { n: t.int() })
const bus = createBus(memoryBroker())
let total = 0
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
  ],
  consumers: [
    on(Added, ({ n }) => {
      total += n
    }),
  ],
})

const app = createApp({ bus, modules: [counter], docs: { title: 'Smoke', version: '1' } })
const server = await serve(app, { port: 0, hostname: '127.0.0.1', signals: false })
const api = createClient(server.url)

const added = await api['POST /add']({ body: { n: 2 } })
assert.deepEqual(added.data, { n: 2 })
assert.equal((await api['POST /add']({ body: { n: 'x' } })).error.code, 'invalid_request')
const seen = []
for await (const n of (await api['GET /count/:n']({ params: { n: 3 } })).data) seen.push(n)
assert.deepEqual(seen, [0, 1, 2])
assert.equal((await fetch(`${server.url}/openapi.json`)).status, 200)
await server.close()
assert.equal(total, 2)
const { Bun, Deno } = globalThis
console.log(Bun?.version ?? Deno?.version.deno ?? process.version)
