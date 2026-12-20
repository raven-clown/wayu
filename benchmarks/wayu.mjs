import { createApp, route, serve, t } from 'wayujs'
const User = t.object({ id: t.int(), name: t.string() })
const app = createApp({ routes: [
  route.get('/', () => 'hi'),
  route.get('/users/:id', { params: { id: t.int() }, query: { name: t.string() }, returns: User }, (c) => ({ id: c.params.id, name: c.query.name })),
  route.post('/users', { body: { name: t.string(), age: t.int(), tags: t.array(t.string()) }, returns: User }, (c) => ({ id: c.body.age, name: c.body.name })),
] })
await serve(app, { port: 4000 })
