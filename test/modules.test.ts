import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  connect,
  createApp,
  createBus,
  defineModule,
  memoryBroker,
  on,
  route,
  select,
  serve,
  t,
} from '../src/index.ts'
import { Placed } from './support/contract.ts'

test('modules: select, connect in process or over the network, trace passed on', async () => {
  const seen: (string | null)[] = []
  const users = defineModule('users', {
    routes: [
      route.get('/users/:id', { returns: { id: t.string() }, errors: { not_found: 404 } }, (c) => {
        seen.push(c.header('traceparent'))
        if (c.params.id === '0') throw c.fail('not_found')
        return { id: c.params.id }
      }),
    ],
  })
  const other = defineModule('other', { routes: [route.get('/o', () => 1)] })
  const trace = `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`
  const server = await serve(createApp({ modules: [users] }), {
    port: 0,
    hostname: '127.0.0.1',
    signals: false,
  })
  for (const api of [connect(users), connect(users, server.url)]) {
    assert.deepEqual(
      (await api['GET /users/:id']({ params: { id: '5' }, from: { traceparent: trace } })).data,
      { id: '5' },
    )
    assert.equal((await api['GET /users/:id']({ params: { id: '0' } })).error?.code, 'not_found')
  }
  await server.close()
  assert.ok([seen[0], seen[2]].every((s) => s!.startsWith(`00-${'a'.repeat(32)}`) && s !== trace))
  const picked = createApp({ modules: select([users, other], 'other') })
  assert.equal(picked.routes.length, 1)
  assert.throws(() => select([users], 'nope'), /no module "nope"/)
  assert.throws(
    () => createApp({ modules: [defineModule('a', { consumers: [on(Placed, () => {})] })] }),
    /needs a "bus"/,
  )
})

test('a module named "bus" counts for readiness next to the real bus', async () => {
  let isReady = false
  const app = createApp({
    bus: createBus(memoryBroker()),
    modules: [defineModule('bus', { ready: () => isReady })],
  })
  assert.deepEqual(await app.ready(), { ok: false, checks: { bus: false } })
  isReady = true
  assert.deepEqual(await app.ready(), { ok: true, checks: { bus: true } })
})
