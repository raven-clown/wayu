import { createApp, defineModule, route, t } from 'wayux'

const hello = defineModule('hello', {
  routes: [
    route.get('/hello/:name', { returns: { message: t.string() } }, (c) => ({
      message: `Hello, ${c.params.name}`,
    })),
    route.get('/health', { returns: { ok: t.boolean() } }, () => ({ ok: true })),
  ],
})

const app = createApp({ modules: [hello] })

// Cloudflare Workers calls the fetch handler on the default export.
// No serve() call is needed, and no Node APIs are used.
export default app
