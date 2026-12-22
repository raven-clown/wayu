import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cors, createApp, route, serve, t } from '../src/index.ts'
import { http } from './support/http.ts'

test('replies: undeclared fields never leave, wrong shapes become a plain 500', async () => {
  const seen: unknown[] = []
  const Public = t.object({ id: t.int() })
  const app = createApp({
    onError: (e) => seen.push(e),
    routes: [
      route.get('/ok', { returns: t.array(Public) }, () => [{ id: 1, password: 'secret' }]),
      route.get('/bad', { returns: Public }, () => ({ id: 1.5 })),
      route.get('/boom', () => {
        throw new Error('db password is 123')
      }),
      route.get('/none', () => {}),
    ],
  })
  assert.equal(await (await http(app, '/ok')).text(), '[{"id":1}]')
  for (const path of ['/bad', '/boom']) {
    const r = await http(app, path)
    assert.equal(r.status, 500)
    assert.deepEqual(await r.json(), {
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      code: 'internal',
      detail: 'Something went wrong',
    })
  }
  assert.equal(seen.length, 2)
  assert.equal((await http(app, '/none')).status, 204)
})

test('cookies add up and headers survive errors', async () => {
  const app = createApp({
    routes: [
      route.get('/', { errors: { gone: 410 } }, (c) => {
        c.set('set-cookie', 'a=1')
        c.set('Set-Cookie', 'b=2')
        c.set('content-type', 'image/png')
        throw c.fail('gone', 'bye')
      }),
    ],
  })
  const r = await http(app, '/')
  assert.deepEqual(r.headers.getSetCookie(), ['a=1', 'b=2'])
  assert.equal(r.headers.get('content-type'), 'application/problem+json')
  assert.deepEqual(await r.json(), {
    type: 'about:blank',
    title: 'Gone',
    status: 410,
    code: 'gone',
    detail: 'bye',
  })
})

test('cors covers preflight, errors and unknown origins', async () => {
  const app = createApp({
    use: [cors({ origin: ['https://a.com'] })],
    routes: [route.get('/', () => 1)],
  })
  const pre = await http(app, '/', {
    method: 'OPTIONS',
    headers: { origin: 'https://a.com', 'access-control-request-method': 'GET' },
  })
  assert.equal(pre.status, 204)
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://a.com')
  assert.equal(
    (await http(app, '/nope', { headers: { origin: 'https://a.com' } })).headers.get(
      'access-control-allow-origin',
    ),
    'https://a.com',
  )
  const other = await http(app, '/', { headers: { origin: 'https://evil.com' } })
  assert.equal(other.headers.get('access-control-allow-origin'), null)
  assert.equal(other.headers.get('vary'), 'Origin')
})

test('a header value or status that cannot be sent becomes a plain 500 and reaches onError', async () => {
  const errors: unknown[] = []
  const app = createApp({
    onError: (error) => void errors.push(error),
    routes: [
      route.get('/echo', (c) => {
        c.set('location', decodeURIComponent(c.search))
        return 'ok'
      }),
      route.get('/late', (c) => {
        c.after((reply) => {
          reply.headers['x-late'] = 'a\nb'
        })
        return 'ok'
      }),
      route.get('/status', (c) => {
        c.status = 99
        return 'x'
      }),
    ],
  })
  for (const path of ['/echo?%E0%B8%AA', '/echo?a%0D%0Aset-cookie:x=1', '/late', '/status']) {
    const response = await http(app, path)
    assert.equal(response.status, 500, path)
    assert.equal((await response.json()).code, 'internal', path)
    assert.equal(response.headers.get('set-cookie'), null, path)
  }
  assert.equal(errors.length, 4)
  assert.equal((await http(app, '/echo?/next')).headers.get('location'), '/next')
})

test('a stream is closed when its reply cannot be sent', async () => {
  let closed = 0
  const app = createApp({
    onError: () => {},
    routes: [
      route.get('/', (c) => {
        c.after((reply) => {
          reply.headers['x-late'] = 'a\nb'
        })
        return new Response(new ReadableStream({ cancel: () => void closed++ }))
      }),
    ],
  })
  assert.equal((await http(app, '/')).status, 500)
  assert.equal(closed, 1)
  const server = await serve(app, { port: 0, hostname: '127.0.0.1', signals: false })
  try {
    assert.equal((await fetch(server.url)).status, 500)
    assert.equal(closed, 2)
  } finally {
    await server.close()
  }
})

test('an error does not keep the headers that described the answer', async () => {
  const app = createApp({
    onError: () => {},
    routes: [
      route.get('/', (c) => {
        c.set('cache-control', 'public, max-age=86400')
        c.set('etag', '"v1"')
        c.set('content-disposition', 'attachment')
        c.set('set-cookie', 'a=1')
        c.set('x-id', '7')
        throw new Error('db down')
      }),
      route.get('/range', { errors: { bad_range: 416 } }, (c) => {
        c.set('cache-control', 'max-age=60')
        c.set('content-range', 'bytes */1234')
        throw c.fail('bad_range')
      }),
    ],
  })
  const range = await http(app, '/range')
  assert.equal(range.headers.get('content-range'), 'bytes */1234')
  assert.equal(range.headers.get('cache-control'), 'max-age=60')
  const { status, headers } = await http(app, '/')
  assert.equal(status, 500)
  assert.equal(headers.get('cache-control'), 'no-store')
  assert.equal(headers.get('etag'), null)
  assert.equal(headers.get('content-disposition'), null)
  assert.deepEqual(headers.getSetCookie(), ['a=1'])
  assert.equal(headers.get('x-id'), '7')
})
