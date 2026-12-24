import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as z from 'zod'
import { createApp, route, t } from '../src/index.ts'
import { http } from './support/http.ts'
import { createSample } from './support/sample-app.ts'

test('openapi', async () => {
  const doc = (await (await http(createSample().app, '/openapi.json')).json()) as any
  assert.equal(doc.openapi, '3.1.0')
  const op = doc.paths['/v1/users/{id}'].get
  assert.deepEqual(op.parameters, [
    { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
  ])
  assert.equal(op.responses[404].description, 'not_found')
  assert.deepEqual(op.responses[200].content['application/json'].schema.required, ['id'])
  const zod = createApp({
    routes: [route.post('/z', { body: z.object({ n: z.number() }) }, () => 1)],
  }).openapi() as any
  assert.equal(
    zod.paths['/z'].post.requestBody.content['application/json'].schema.properties.n.type,
    'number',
  )
})

test('openapi keeps odd paths as plain keys', () => {
  const doc = createApp({
    routes: [
      route.get('/__proto__', () => 1),
      route.post('/__proto__', () => 2),
      route.get('/files/*', () => 3),
    ],
  }).openapi() as any
  assert.deepEqual(Object.keys(doc.paths), ['/__proto__', '/files/{rest}'])
  assert.deepEqual(Object.keys(doc.paths['/__proto__']), ['get', 'post'])
  assert.equal(({} as any).get, undefined)
})

test('the docs page runs only the pinned reference script', async () => {
  const response = await http(createSample().app, '/docs')
  const page = await response.text()
  const [tag] = page.match(/<script src=[^>]+>/) ?? []
  assert.match(tag!, /@scalar\/api-reference@\d+\.\d+\.\d+\//)
  assert.match(tag!, /integrity="sha256-[A-Za-z0-9+/]+=*"/)
  assert.match(tag!, /crossorigin="anonymous"/)
  const src = /src="([^"]+)"/.exec(tag!)?.[1] ?? 'missing'
  const policy = response.headers.get('content-security-policy') ?? ''
  assert.match(policy, new RegExp(`script-src ${src.replaceAll('.', '\\.')};`))

  const servers = [{ url: 'https://api.example.com/v1' }, { url: '/relative' }]
  const app = createApp({ routes: [], docs: { title: 'T', version: '1', servers } })
  const withServers = (await http(app, '/docs')).headers.get('content-security-policy')
  assert.match(withServers!, /connect-src 'self' https:\/\/api\.example\.com;/)
})

test('a deprecated route is marked deprecated in openapi and still works', async () => {
  const app = createApp({
    routes: [
      route.get('/v1/users', { deprecated: true }, () => [{ id: 1 }]),
      route.get('/v2/users', {}, () => [{ id: 2 }]),
    ],
  })
  const doc = app.openapi() as any
  assert.equal(doc.paths['/v1/users'].get.deprecated, true)
  assert.equal('deprecated' in doc.paths['/v2/users'].get, false)
  const response = await http(app, '/v1/users')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), [{ id: 1 }])
})

test('openapi requires only the keys that must be there', () => {
  const body = {
    id: t.int(),
    any: t.unknown(),
    nick: t.nullable(t.optional(t.string())),
    size: t.union(t.optional(t.string()), t.int()),
  }
  const app = createApp({ routes: [route.post('/', { body }, () => 1)] })
  const { paths } = app.openapi() as any
  const { schema } = paths['/'].post.requestBody.content['application/json']
  assert.deepEqual(schema.required, ['id'])
})

test('openapi leaves out a pattern whose flags it cannot say', () => {
  const patternOf = (pattern: RegExp) => t.string({ pattern }).json.pattern
  assert.equal(patternOf(/^abc$/i), undefined)
  assert.equal(patternOf(/^a.c$/s), undefined)
  assert.equal(patternOf(/^abc$/), '^abc$')
  assert.equal(patternOf(/^abc$/dgu), '^abc$')
})
