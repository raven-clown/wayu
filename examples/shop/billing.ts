import { defineModule, on, route, t } from 'wayujs'
import { bus, OrderPaid, OrderPlaced } from './events.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export const billing = defineModule('billing', {
  routes: [
    route.get(
      '/billing/limits/:customer',
      { returns: { limit: t.int() }, errors: { unknown_customer: 404 } },
      (c) => {
        if (c.params.customer === 'nobody') throw c.fail('unknown_customer')
        return { limit: 10_000 }
      },
    ),
  ],
  consumers: [
    on(OrderPlaced, { retries: 3 }, async (order, info) => {
      await sleep(Number(process.env.CHARGE_MS ?? 20)) // the payment provider
      await bus.publish(OrderPaid, { id: order.id }, { id: `paid-${order.id}`, from: info })
    }),
  ],
})
