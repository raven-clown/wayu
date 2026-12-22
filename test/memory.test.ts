import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { z } from 'zod'
import { createApp, createBus, defineModule, event, memoryBroker, on, t } from '../src/index.ts'
import { contract } from './support/contract.ts'
import { until } from './support/until.ts'

test('events in memory: every module gets a copy, retries, dead letters', async () => {
  const broker = memoryBroker()
  await contract(
    () => broker,
    async () => broker.dead.length,
  )
})

test('an event arrives as its schema gives it, and data the consumer could not read is refused', async () => {
  const Shipped = event('shipped', z.object({ at: z.coerce.date(), tags: z.array(z.string()) }))
  const Counted = event('counted', z.object({ n: z.string().transform(Number) }))
  const Gone = event(
    'gone',
    z.string().transform(() => undefined),
  )
  const Timed = event('timed', z.object({ at: z.unknown().transform(() => Math.random()) }))
  const Stamped = event('stamped', z.object({ at: z.date() }))
  const broker = memoryBroker()
  const bus = createBus(broker)
  const got: { at: Date; tags: string[] }[] = []
  const app = createApp({
    bus,
    modules: [defineModule('a', { consumers: [on(Shipped, (data) => void got.push(data))] })],
  })
  await app.start()
  const at = new Date('2026-12-24T10:00:00.000Z')
  await bus.publish(Shipped, { at, tags: ['x'], extra: 1 } as never)
  await until(() => got.length === 1)
  assert.deepEqual(got[0], { at, tags: ['x'] })
  await assert.rejects(bus.publish(Counted, { n: '5' }), /"counted".*cannot be read.*n Invalid/)
  await assert.rejects(bus.publish(Gone, 'x'), /"gone".*cannot be read/)
  await assert.rejects(bus.publish(Stamped, { at }), /"stamped".*cannot be read.*at Invalid/)
  await bus.publish(Timed, { at: 0 })
  assert.equal(broker.dead.length, 0)
  await app.stop()
})

test('a retry leaves nothing behind, and stopping does not run a waiting retry', async () => {
  const signals = new Set<AbortSignal>()
  const add = AbortSignal.prototype.addEventListener
  AbortSignal.prototype.addEventListener = function (this: AbortSignal, ...args: unknown[]) {
    signals.add(this)
    return Reflect.apply(add, this, args)
  } as typeof add
  const Tried = event('tried', { id: z.number() })
  const bus = createBus(memoryBroker())
  const seen = new Map<number, number>()
  let stuck = 0
  const app = createApp({
    bus,
    onError: () => {},
    modules: [
      defineModule('a', {
        consumers: [
          on(Tried, { backoff: 1 }, ({ id }) => {
            seen.set(id, (seen.get(id) ?? 0) + 1)
            if (seen.get(id) === 1) throw new Error('once')
          }),
          on(Tried, { name: 'stuck', backoff: 60_000 }, ({ id }) => {
            if (id !== 0) return
            stuck++
            throw new Error('always')
          }),
        ],
      }),
    ],
  })
  try {
    await app.start()
    for (let id = 1; id <= 20; id++) await bus.publish(Tried, { id })
    await until(() => [...seen.values()].filter((n) => n === 2).length === 20)
    const left = () => [...signals].reduce((n, s) => n + getEventListeners(s, 'abort').length, 0)
    await until(() => left() === 0, 1000)
    await bus.publish(Tried, { id: 0 })
    await until(() => stuck === 1)
    const start = performance.now()
    await app.stop()
    assert.ok(performance.now() - start < 1000, 'stopping must not wait for the retry')
    assert.equal(stuck, 1)
    assert.equal(left(), 0)
  } finally {
    AbortSignal.prototype.addEventListener = add
  }
})

test('a module that cannot subscribe to everything handles nothing', async () => {
  const memory = memoryBroker()
  const First = event('first', { id: t.int() })
  const Second = event('second', { id: t.int() })
  const bus = createBus({
    ...memory,
    subscribe: (topic, ...rest) =>
      topic === 'second' ? Promise.reject(new Error('no room')) : memory.subscribe(topic, ...rest),
  })
  let handled = 0
  const count = () => void handled++
  const app = createApp({
    bus,
    modules: [defineModule('a', { consumers: [on(First, count), on(Second, count)] })],
  })
  await assert.rejects(app.start(), /no room/)
  await bus.publish(First, { id: 1 })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(handled, 0)
})

test('every try gets the event as it was published', async () => {
  const Paid = event('paid', { amount: t.number(), lines: t.array(t.string()) })
  const bus = createBus(memoryBroker())
  const seen: string[] = []
  const pay = on(Paid, { backoff: 1 }, (data) => {
    seen.push(JSON.stringify(data))
    data.amount *= 100
    data.lines.push('fee')
    if (seen.length < 3) throw new Error('later')
  })
  const app = createApp({ bus, modules: [defineModule('a', { consumers: [pay] })] })
  await app.start()
  await bus.publish(Paid, { amount: 12.5, lines: ['book'] })
  await until(() => seen.length === 3)
  assert.deepEqual(seen, Array(3).fill('{"amount":12.5,"lines":["book"]}'))
  await app.stop()
})

test('a retry still runs when the event would not pass its checks any more', async () => {
  let isExpired = false
  const Offer = event('offer', z.object({ n: z.number().refine(() => !isExpired, 'expired') }))
  const broker = memoryBroker()
  const bus = createBus(broker)
  const seen: number[] = []
  const take = on(Offer, { backoff: 1 }, ({ n }) => {
    isExpired = true
    if (seen.push(n) < 3) throw new Error('later')
  })
  const app = createApp({ bus, modules: [defineModule('a', { consumers: [take] })] })
  await app.start()
  await bus.publish(Offer, { n: 1 })
  await until(() => seen.length === 3)
  assert.equal(broker.dead.length, 0)
  await app.stop()
})

test('an event from another system always has an id of its own and a text time', async () => {
  const Placed = event('placed', { n: t.int() })
  const broker = memoryBroker()
  const infos: { id: string; time: string }[] = []
  const errors: string[] = []
  const app = createApp({
    bus: createBus(broker),
    onError: (_, info) => void errors.push((info as { id: string }).id),
    modules: [
      defineModule('a', {
        consumers: [on(Placed, { concurrency: 1 }, (_, info) => void infos.push(info))],
      }),
    ],
  })
  await app.start()
  const at = '2026-12-24T10:00:00.000Z'
  const heads = [
    { id: 'x', time: 'now' },
    { id: 7, time: Date.parse(at) },
    { id: null, time: { x: 1 } },
    { time: 1e300 },
  ]
  for (const [n, head] of heads.entries())
    await broker.publish('placed', JSON.stringify({ ...head, data: { n } }))
  await broker.publish('placed', '{"data":{}}')
  await until(() => infos.length === 4 && errors.length === 1)
  assert.deepEqual(
    infos.map((info) => info.time),
    ['now', at, '', ''],
  )
  const [first, second, third, fourth] = infos.map((info) => info.id)
  assert.deepEqual([first, second], ['x', '7'])
  assert.match(`${third} ${fourth}`, /^[\da-f-]{36} [\da-f-]{36}$/)
  assert.notEqual(third, fourth)
  assert.deepEqual(errors, ['unknown'])
  await app.stop()
})

test('stopping one copy of a module leaves the events to the other', async () => {
  const Moved = event('moved', { id: t.int() })
  for (const first of [0, 1]) {
    const broker = memoryBroker()
    const seen: string[] = []
    const apps = ['one', 'two'].map((who) =>
      createApp({
        bus: createBus(broker),
        modules: [
          defineModule('a', { consumers: [on(Moved, ({ id }) => void seen.push(`${who}${id}`))] }),
        ],
      }),
    )
    for (const app of apps) await app.start()
    const publish = (id: number) => createBus(broker).publish(Moved, { id })
    await publish(1)
    await until(() => seen.length === 1)
    await apps[first]!.stop()
    await publish(2)
    await until(() => seen.length === 2)
    assert.equal(seen[1], first === 0 ? 'two2' : 'one2')
    await apps[1 - first]!.stop()
  }
})

test('while one copy of a module finishes its work, the other gets the new events', async () => {
  const Moved = event('moved', { id: t.int() })
  const broker = memoryBroker()
  const seen: string[] = []
  let finish = () => {}
  const slow = new Promise<void>((resolve) => {
    finish = resolve
  })
  const [old, next] = ['old', 'next'].map((who) =>
    createApp({
      bus: createBus(broker),
      modules: [
        defineModule('a', {
          consumers: [
            on(Moved, async ({ id }) => {
              seen.push(`${who}${id}`)
              if (id === 1) await slow
            }),
          ],
        }),
      ],
    }),
  )
  await old!.start()
  await next!.start()
  const bus = createBus(broker)
  await bus.publish(Moved, { id: 1 })
  await until(() => seen.length === 1)
  const stopped = next!.stop()
  await bus.publish(Moved, { id: 2 })
  await until(() => seen.length === 2)
  assert.deepEqual(seen, ['next1', 'old2'])
  finish()
  await stopped
  await old!.stop()
})
