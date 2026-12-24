import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Redis } from 'ioredis'
import { redisBroker } from '../src/brokers/redis.ts'
import { createApp, createBus, defineModule, on } from '../src/index.ts'
import { contract, Placed } from './support/contract.ts'
import { until } from './support/until.ts'

const url = process.env.REDIS_URL

test('events on Redis: same behaviour', { skip: !url }, async () => {
  const redis = new Redis(url!)
  await redis.flushall()
  await contract(
    () => redisBroker(new Redis(url!)),
    (g) => redis.xlen(`events:placed.dead.${g}`),
  )
  assert.equal((await redis.xpending('events:placed', 'b'))[0], 0)
  redis.disconnect()
})

test('Redis: replicas share work, a dead process is taken over, a slow one is not, a killer event is buried', {
  skip: !url,
}, async () => {
  const redis = new Redis(url!)
  await redis.flushall()
  const bus = createBus(redisBroker(new Redis(url!)))
  for (let id = 0; id < 20; id++) await bus.publish(Placed, { id })
  // A process read two events and died. The second event has already killed six processes.
  await redis.xgroup('CREATE', 'events:placed', 'w', '0')
  const got = (await redis.call(
    'XREADGROUP',
    'GROUP',
    'w',
    'ghost',
    'COUNT',
    2,
    'STREAMS',
    'events:placed',
    '>',
  )) as any
  const [first, second] = got[0][1].map((e: any) => e[0])
  await redis.call('XCLAIM', 'events:placed', 'w', 'ghost', 0, second, 'RETRYCOUNT', 6)
  assert.ok(first)
  const seen: string[] = []
  const apps = ['x', 'y'].map((who) =>
    createApp({
      onError() {},
      bus: createBus(redisBroker(new Redis(url!), { takeover: 150 })),
      modules: [
        defineModule('w', {
          consumers: [
            on(Placed, { concurrency: 2 }, async (d) => {
              await new Promise((r) => setTimeout(r, d.id === 7 ? 600 : 5))
              seen.push(`${who}${d.id}`)
            }),
          ],
        }),
      ],
    }),
  )
  await Promise.all(apps.map((a) => a.start()))
  await until(() => seen.length >= 19)
  await new Promise((r) => setTimeout(r, 300))
  assert.deepEqual(
    seen.map((s) => +s.slice(1)).sort((a, b) => a - b),
    [...Array(20).keys()].filter((i) => i !== 1),
  ) // each exactly once, 1 is buried
  assert.equal(new Set(seen.map((s) => s[0])).size, 2)
  assert.equal(await redis.xlen('events:placed.dead.w'), 1)
  await Promise.all(apps.map((a) => a.stop()))
  await bus.broker.close()
  redis.disconnect()
})

test('Redis: any takeover time works, also an odd one', { skip: !url }, async () => {
  const redis = new Redis(url!)
  await redis.flushall()
  const bus = createBus(redisBroker(redis, { takeover: 125 }))
  const seen: number[] = []
  const app = createApp({
    bus,
    modules: [defineModule('odd', { consumers: [on(Placed, ({ id }) => void seen.push(id))] })],
  })
  await app.start()
  await bus.publish(Placed, { id: 1 })
  await until(() => seen.length === 1, 2000)
  await app.stop()
})
