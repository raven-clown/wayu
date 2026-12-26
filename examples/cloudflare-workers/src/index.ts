import { createApp, route, t } from '../../../src/index.ts'

const hello = route.get('/hello/:name', {
  params: { name: t.string() },
  response: { message: t.string() },
  handler: ({ params }) => ({ message: `Hello, ${params.name}` }),
})

const health = route.get('/health', {
  response: { ok: t.boolean() },
  handler: () => ({ ok: true }),
})

const app = createApp({ routes: [hello, health] })

// Cloudflare Workers calls the fetch handler on the default export.
// No serve() call is needed, and no Node APIs are used.
export default app
