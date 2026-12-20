import { createApp, select, serve } from 'wayujs'
import { billing } from './billing.ts'
import { bus } from './events.ts'
import { orders } from './orders.ts'

// MODULES=billing runs only billing. Unset, everything runs in this one process.
export const app = createApp({
  modules: select([orders, billing], process.env.MODULES),
  bus,
  docs: { title: 'Shop', version: '1.0.0' },
})

const running = await serve(app, {
  port: Number(process.env.PORT ?? 3000),
  admin: Number(process.env.ADMIN_PORT ?? 9090),
})
console.log(`${process.env.MODULES ?? 'all modules'} on ${running.url}`)
