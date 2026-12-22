import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, middleware, route } from '../src/index.ts'
import { http } from './support/http.ts'

test('routing: exact, param and wildcard, in any order', async () => {
  const app = createApp({
    routes: [
      route.get('/a/*', (c) => `rest:${c.params['*']}`),
      route.get('/a/:id', (c) => `id:${c.params.id}`),
      route.get('/a/me', () => 'me'),
      route.get('/a/:x/edit', (c) => `edit:${c.params.x}`),
      route.get('/', () => 'root'),
      route.post('/a/me', () => 'posted'),
    ],
  })
  const get = async (p: string) => (await http(app, p)).text()
  assert.equal(await get('/'), 'root')
  assert.equal(await get('/a/me'), 'me')
  assert.equal(await get('/a/7?x=/y/'), 'id:7')
  assert.equal(await get('/a/me/edit'), 'edit:me')
  assert.equal(await get('/a/b/c/d'), 'rest:b/c/d')
  assert.equal(await get('/a/caf%C3%A9%2Fx'), 'id:caf\u00e9/x')
  assert.equal((await http(app, '/a/%zz')).status, 422)
  assert.equal((await http(app, '/nope')).status, 404)
  const wrong = await http(app, '/a/me', { method: 'DELETE' })
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.get('allow'), 'HEAD, GET, POST')
  const head = await http(app, '/a/me', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
})

test('mistakes are found at startup', () => {
  const ok = () => 1
  assert.throws(() => createApp({ routes: [route.get('/a', ok), route.get('/a', ok)] }), /twice/)
  assert.throws(
    () => createApp({ routes: [route.get('/a/:id', ok), route.get('/a/:name', ok)] }),
    /twice/,
  )
  assert.throws(() => createApp({ routes: [route.get('/:a/:a', ok)] }), /used twice/)
  assert.throws(
    () => createApp({ routes: [route.get('/a', { errors: { x: 200 } }, ok)] }),
    /400 to 599/,
  )
  const m = middleware({ errors: { x: 401 } }, () => {})
  assert.throws(
    () => createApp({ routes: [route.get('/a', { use: [m], errors: { x: 403 } }, ok)] }),
    /both 401 and 403/,
  )
})

test('a path with another method falls back to a wider route that has the method', async () => {
  const app = createApp({
    routes: [
      route.get('/*', (c) => `page:${c.params['*']}`),
      route.post('/login', () => 'login'),
      route.delete('/users/:id', (c) => `gone:${c.params.id}`),
      route.get('/users/*', (c) => `users:${c.params['*']}`),
    ],
  })
  const text = async (path: string, method = 'GET') => (await http(app, path, { method })).text()
  assert.equal(await text('/login'), 'page:login')
  assert.equal(await text('/login', 'POST'), 'login')
  assert.equal(await text('/users/7'), 'users:7')
  assert.equal(await text('/users/7', 'DELETE'), 'gone:7')
  assert.equal((await http(app, '/login', { method: 'HEAD' })).status, 200)
  const wrong = await http(app, '/login', { method: 'PUT' })
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.get('allow'), 'POST')
})
