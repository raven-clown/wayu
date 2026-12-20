// Sends one event through Redis with one version of ioredis.

import { Redis } from 'ioredis'
import { createApp, createBus, defineModule, event, on, t } from 'wayujs'
import { redisBroker } from 'wayujs/redis'

const Sent = event('sent', { n: t.int() })
const prefix = `compat:${crypto.randomUUID()}:`
const bus = createBus(redisBroker(new Redis(process.env.REDIS_URL), { prefix }))
let resolve
const arrived = new Promise((r) => {
  resolve = r
})
const listener = defineModule('listener', {
  consumers: [on(Sent, ({ n }) => resolve(n))],
})
const app = createApp({ bus, modules: [listener] })
await app.start()
await bus.publish(Sent, { n: 7 })
if ((await arrived) !== 7) throw new Error('wrong event')
await app.stop()
console.log('ok')
