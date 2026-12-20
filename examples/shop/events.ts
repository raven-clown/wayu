import { Redis } from 'ioredis'
import { createBus, event, memoryBroker, t } from 'wayujs'
import { redisBroker } from 'wayujs/redis'

export const OrderPlaced = event('order.placed', {
  id: t.string(),
  customer: t.string(),
  total: t.int({ min: 1 }),
})
export const OrderPaid = event('order.paid', { id: t.string() })

const { REDIS_URL, EVENT_TAKEOVER_MS } = process.env
export const bus = createBus(
  REDIS_URL
    ? redisBroker(new Redis(REDIS_URL), { takeover: Number(EVENT_TAKEOVER_MS ?? 30_000) })
    : memoryBroker(),
  { source: 'shop' },
)
