import { createApp, defineModule, route, serve, t } from 'wayux'

const hello = defineModule('hello', {
  routes: [
    route.get('/hello/:name', { returns: { message: t.string() } }, (c) => ({
      message: `Hello, ${c.params.name}`,
    })),
    route.get('/health', { returns: { ok: t.boolean() } }, () => ({ ok: true })),
  ],
})

const app = createApp({ modules: [hello] })

const running = await serve(app, {
  port: Number(Deno.env.get('PORT') ?? 8000),
  admin: Number(Deno.env.get('ADMIN_PORT') ?? 9090),
})
console.log(`wayux on Deno at ${running.url}`)
