import { connect, defineModule, on, route, t } from 'wayujs'
import { billing as billingModule } from './billing.ts'
import { bus, OrderPaid, OrderPlaced } from './events.ts'

const Order = t.object({ id: t.string(), customer: t.string(), total: t.int(), paid: t.boolean() })
const store = new Map<string, { id: string; customer: string; total: number; paid: boolean }>() // use a database for more than one replica

const billing = connect(billingModule, process.env.BILLING_URL, { timeout: 2_000, retries: 2 })

export const orders = defineModule('orders', {
  routes: [
    route.post(
      '/orders',
      {
        body: { customer: t.string({ min: 1 }), total: t.int({ min: 1 }) },
        returns: Order,
        errors: { over_limit: 409, billing_down: 503 },
      },
      async (c) => {
        const { data, error } = await billing['GET /billing/limits/:customer']({
          params: { customer: c.body.customer },
          from: c,
        })
        if (error)
          throw c.fail(
            error.code === 'unknown_customer' ? 'over_limit' : 'billing_down',
            error.detail,
          )
        if (c.body.total > data.limit) throw c.fail('over_limit')
        const order = { id: crypto.randomUUID(), ...c.body, paid: false }
        store.set(order.id, order)
        await bus.publish(OrderPlaced, order, { id: order.id, from: c })
        c.status = 201
        return order
      },
    ),
    route.get('/orders/:id', { returns: Order, errors: { not_found: 404 } }, (c) => {
      const order = store.get(c.params.id)
      if (!order) throw c.fail('not_found')
      return order
    }),
    route.get('/orders', { returns: { placed: t.int(), paid: t.int() } }, () => ({
      placed: store.size,
      paid: [...store.values()].filter((o) => o.paid).length,
    })),
  ],
  consumers: [
    on(OrderPaid, ({ id }) => {
      const order = store.get(id)
      if (order) order.paid = true // safe to run twice
    }),
  ],
})
