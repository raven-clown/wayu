import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as v from 'valibot'
import * as z from 'zod'
import * as z3 from 'zod/v3'
import { createApp, route, t } from '../src/index.ts'
import { http, json } from './support/http.ts'

test('validation: coercion, defaults, unknown keys, every issue reported', async () => {
  const app = createApp({
    routes: [
      route.get(
        '/s',
        {
          query: {
            page: t.optional(t.int({ min: 1 }), 1),
            tag: t.optional(t.array(t.string())),
            on: t.optional(t.boolean()),
          },
        },
        (c) => c.query,
      ),
      route.post(
        '/u',
        {
          body: {
            name: t.string({ min: 2 }),
            age: t.int(),
            address: t.object({ zip: t.string() }),
          },
        },
        (c) => c.body,
      ),
      route.post('/z', { body: z.object({ n: z.number().min(3) }) }, (c) => c.body.n),
    ],
  })
  assert.deepEqual(await (await http(app, '/s')).json(), { page: 1 })
  assert.deepEqual(await (await http(app, '/s?page=2&tag=a&tag=b&on=true')).json(), {
    page: 2,
    tag: ['a', 'b'],
    on: true,
  })
  assert.deepEqual(await (await http(app, '/s?tag=a')).json(), { page: 1, tag: ['a'] })
  for (const bad of ['', '0', '1.5', '0x10', 'abc', '%20'])
    assert.equal((await http(app, `/s?page=${bad}`)).status, 422, bad)
  assert.deepEqual(
    await (
      await http(app, '/u', json({ name: 'Al', age: 3, admin: true, address: { zip: '1', x: 1 } }))
    ).json(),
    { name: 'Al', age: 3, address: { zip: '1' } },
  )
  const bad = await http(app, '/u', json({ name: 'A', age: '3', address: {} }))
  assert.equal(bad.headers.get('content-type'), 'application/problem+json')
  assert.deepEqual(
    ((await bad.json()) as any).issues.map((i: any) => i.path.join('.')),
    ['name', 'age', 'address.zip'],
  )
  assert.equal((await http(app, '/z', json({ n: 1 }))).status, 422)
  assert.equal(await (await http(app, '/z', json({ n: 5 }))).json(), 5)
})

test('the fast query path matches URLSearchParams', async () => {
  const app = createApp({
    routes: [
      route.get(
        '/',
        { query: { a: t.optional(t.string()), b: t.optional(t.array(t.string())) } },
        (c) => c.query,
      ),
    ],
  })
  for (const q of [
    'a=1',
    'a',
    'a=',
    '&&a=1&',
    'a=1&a=2',
    'b=1&b=2&b',
    '=x&a=1',
    'a=b=c',
    'a=1&b',
    '__proto__=1&a=2',
    '',
  ]) {
    const real = new URLSearchParams(q),
      want: Record<string, unknown> = {}
    if (real.has('a')) want.a = real.getAll('a').at(-1)
    if (real.has('b')) want.b = real.getAll('b')
    assert.deepEqual(await (await http(app, `/?${q}`)).json(), want, q)
  }
})

test('a long run of digits is checked in linear time', async () => {
  const app = createApp({
    routes: [route.post('/n', { body: { n: t.number() } }, (c) => c.body)],
  })
  const form = (n: string): RequestInit => ({ method: 'POST', body: new URLSearchParams({ n }) })
  const digits = '1'.repeat(100_000)
  const start = performance.now()
  assert.equal((await http(app, '/n', form(`${digits}x`))).status, 422)
  assert.ok(performance.now() - start < 1000, 'the check must not go back over the digits')
  for (const [text, n] of [
    ['1.', 1],
    ['.5', 0.5],
    ['-2.50', -2.5],
    ['1e3', 1000],
    ['3.E2', 300],
  ] as const)
    assert.deepEqual(await (await http(app, '/n', form(text))).json(), { n }, text)
  for (const text of ['', '.', '-', '1.2.3', 'e3', '0x10', ' 1', 'Infinity'])
    assert.equal((await http(app, '/n', form(text))).status, 422, text)
})

test('bodies: limit, bad JSON, wrong type, forms, __proto__', async () => {
  const app = createApp({
    bodyLimit: 50,
    routes: [
      route.post('/b', { body: t.record(t.unknown()) }, (c) => ({
        keys: Object.keys(c.body),
        polluted: ({} as any).x ?? null,
      })),
      route.post('/f', { body: { n: t.int(), tag: t.array(t.string()) } }, (c) => c.body),
    ],
  })
  assert.equal((await http(app, '/b', json({ a: 'x'.repeat(60) }))).status, 413)
  const lying = json({ a: 'x'.repeat(60) })
  lying.headers = { ...(lying.headers as object), 'content-length': '5' }
  assert.equal((await http(app, '/b', lying)).status, 413)
  const chunks = new ReadableStream({
    start(c) {
      for (let i = 0; i < 10; i++) c.enqueue(new TextEncoder().encode('          '))
      c.close()
    },
  })
  assert.equal(
    (
      await http(app, '/b', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: chunks,
        duplex: 'half',
      } as RequestInit)
    ).status,
    413,
  )
  assert.equal((await http(app, '/b', { ...json(0), body: '{oops' })).status, 400)
  assert.equal((await http(app, '/b', { method: 'POST', body: '{}' })).status, 415)
  assert.equal((await http(app, '/b', { method: 'POST' })).status, 422)
  assert.equal((await http(app, '/b', { ...json(0), body: '{"__proto__":{"x":1}}' })).status, 422)
  const form = await http(app, '/f', {
    method: 'POST',
    body: new URLSearchParams([
      ['n', '4'],
      ['tag', 'a'],
      ['tag', 'b'],
    ]),
  })
  assert.deepEqual(await form.json(), { n: 4, tag: ['a', 'b'] })
})

test('a body with thousands of problems gets a short answer', async () => {
  const app = createApp({
    routes: [
      route.post('/list', { body: { tags: t.array(t.string()) } }, () => 1),
      route.post('/map', { body: t.record(t.string()) }, () => 1),
    ],
  })
  const wrong = Array.from({ length: 10_000 }, () => 0)
  for (const [path, body] of [
    ['/list', { tags: wrong }],
    ['/map', Object.fromEntries(wrong.entries())],
  ] as const) {
    const response = await http(app, path, json(body))
    assert.equal(response.status, 422)
    assert.equal((await response.json()).issues.length, 100)
  }
  const long = await http(app, '/map', json({ ['k'.repeat(50_000)]: 0 }))
  assert.ok((await long.text()).length < 1000)
})

test('a key that the types call optional may be missing', async () => {
  const shape = {
    any: t.unknown(),
    nick: t.nullable(t.optional(t.string())),
    size: t.union(t.optional(t.string()), t.int()),
  }
  const app = createApp({
    routes: [
      route.post('/', { body: shape, returns: shape }, (c) => c.body),
      route.post('/strict', { body: { nick: t.nullable(t.string()) } }, (c) => c.body),
    ],
  })
  const empty = await http(app, '/', json({}))
  assert.equal(empty.status, 200)
  assert.deepEqual(await empty.json(), {})
  const full = { any: [1], nick: null, size: 2 }
  assert.deepEqual(await (await http(app, '/', json(full))).json(), full)
  assert.equal((await http(app, '/strict', json({}))).status, 422)
})

test('a field may be named like something every object has', async () => {
  const shape = { constructor: t.optional(t.string()), toString: t.optional(t.string()) }
  class Row {
    get toString(): any {
      return 'from a getter'
    }
  }
  const app = createApp({
    routes: [
      route.post('/', { body: shape, returns: shape }, (c) => c.body),
      route.post('/strict', { body: { valueOf: t.string() } }, () => 1),
      route.get('/row', { returns: { toString: t.string() } }, () => new Row()),
      route.get('/p/:constructor', (c) => c.params.constructor),
    ],
  })
  assert.equal(await (await http(app, '/p/x')).text(), 'x')
  const empty = await http(app, '/', json({}))
  assert.equal(empty.status, 200)
  assert.deepEqual(await empty.json(), {})
  const full = { constructor: 'a', toString: 'b' }
  assert.deepEqual(await (await http(app, '/', json(full))).json(), full)
  const missing = (await (await http(app, '/strict', json({}))).json()) as any
  assert.equal(missing.issues[0].message, 'is required')
  assert.deepEqual(await (await http(app, '/row')).json(), { toString: 'from a getter' })
})

test('query lists work with arrays of Valibot and Zod, and inside unions', async () => {
  const app = createApp({
    routes: [
      route.get('/valibot', { query: { tag: v.array(v.string()) } }, (c) => c.query.tag),
      route.get('/zod3', { query: { tag: z3.array(z3.string()).optional() } }, (c) => c.query.tag!),
      route.get(
        '/wrapped',
        { query: { tag: v.optional(v.array(v.string()), []) } },
        (c) => c.query.tag,
      ),
      route.get('/zod', { query: { tag: z.array(z.coerce.date()) } }, (c) => c.query.tag.length),
      route.get('/null', { query: { tag: t.nullable(t.array(t.int())) } }, (c) => c.query.tag),
      route.get('/mixed', { query: { tag: z.union([z.string(), z.array(z.string())]) } }, (c) => [
        c.query.tag,
      ]),
      route.get('/text', { query: { tag: v.string() } }, (c) => [c.query.tag]),
      route.get(
        '/all',
        { query: { tag: v.union([v.literal('all'), v.array(v.pipe(v.string(), v.digits()))]) } },
        (c) => ({ tag: c.query.tag }),
      ),
      route.get(
        '/ids',
        { query: { tag: v.pipe(v.array(v.pipe(v.string(), v.uuid())), v.minLength(1)) } },
        (c) => c.query.tag,
      ),
    ],
  })
  const get = async (path: string) => (await http(app, path)).json()
  assert.deepEqual(await get('/valibot?tag=a&tag=b'), ['a', 'b'])
  assert.deepEqual(await get('/valibot?tag=a'), ['a'])
  assert.deepEqual(await get('/zod3?tag=a'), ['a'])
  assert.deepEqual(await get('/wrapped?tag=a'), ['a'])
  assert.deepEqual(await get('/wrapped'), [])
  assert.deepEqual(await get('/zod?tag=2026-01-01&tag=2026-01-02'), 2)
  assert.deepEqual(await get('/null?tag=1&tag=2'), [1, 2])
  assert.deepEqual(await get('/mixed?tag=a'), ['a'])
  assert.deepEqual(await get('/mixed?tag=a&tag=b'), [['a', 'b']])
  assert.deepEqual(await get('/text?tag=a&tag=b'), ['b'])
  assert.deepEqual(await get('/all?tag=all'), { tag: 'all' })
  const id = '3b241101-e2bb-4255-8caf-4136c566a962'
  assert.deepEqual(await get(`/ids?tag=${id}`), [id])
  assert.deepEqual((await get('/ids?tag=x')).issues[0].path, ['tag', 0])
})

test('a query check written for text never sees more than it can take', async () => {
  const safe = z.custom<string>((k) => !!k && !(k as string).includes('..'))
  const stray: unknown[] = []
  const onStray = (reason: unknown) => void stray.push(reason)
  process.on('unhandledRejection', onStray)
  const app = createApp({
    routes: [
      route.get(
        '/custom',
        { query: { k: z.custom<string>((k) => (k as string).startsWith('user_')) } },
        (c) => [c.query.k],
      ),
      route.get(
        '/upper',
        { query: { k: z.any().transform((k) => (k as string)?.toUpperCase()) } },
        (c) => [c.query.k],
      ),
      route.get(
        '/trim',
        { query: { k: z3.preprocess((k) => (k as string)?.trim(), z3.string().min(2)) } },
        (c) => [c.query.k],
      ),
      route.get(
        '/path',
        { query: { k: z.custom<string>((k) => !(k as string).includes('..')) } },
        (c) => [c.query.k],
      ),
      route.get(
        '/short',
        { query: { k: v.custom<string>((k) => !!k && (k as string).length < 4) } },
        (c) => [c.query.k],
      ),
      route.get('/union', { query: { k: t.union(safe, t.array(safe)) } }, (c) => [c.query.k]),
      route.get(
        '/nested',
        { query: { k: t.union(t.array(safe), t.union(safe, t.int())) } },
        (c) => [c.query.k],
      ),
      route.get(
        '/split',
        {
          query: {
            k: z.preprocess((k) => (k as string)?.split(','), z.array(z.string())).nullable(),
          },
        },
        (c) => [c.query.k],
      ),
      route.get('/coerce', { query: { k: z3.coerce.string() } }, (c) => [c.query.k]),
      route.get('/unknown', { query: { k: t.unknown() } }, (c) => [c.query.k]),
    ],
  })
  try {
    assert.equal((await http(app, '/custom?k=x')).status, 422)
    assert.equal((await http(app, '/trim?k=a')).status, 422)
    for (const path of [
      '/path?k=../x',
      '/path?k=a&k=../x',
      '/short?k=long1',
      '/short?k=a&k=long1',
      '/union?k=../x&k=../y',
      '/nested?k=../x&k=../y',
    ])
      assert.equal((await http(app, path)).status, 422, path)
    const get = async (path: string) => (await http(app, path)).json()
    assert.deepEqual(await get('/custom?k=user_1'), ['user_1'])
    assert.deepEqual(await get('/upper?k=a&k=b'), ['B'])
    assert.deepEqual(await get('/split?k=a,b'), [['a', 'b']])
    assert.deepEqual(await get('/coerce?k=a&k=b'), ['b'])
    assert.deepEqual(await get('/unknown?k=a&k=b'), ['b'])
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(stray, [])
  } finally {
    process.off('unhandledRejection', onStray)
  }
})

test('a whole object schema works as the query', async () => {
  const query = t.object({ tag: t.array(t.string()), n: t.int() }) as any
  const app = createApp({ routes: [route.get('/', { query }, (c) => c.query as object)] })
  assert.deepEqual(await (await http(app, '/?tag=a&n=1')).json(), { tag: ['a'], n: 1 })
})

test('date and date-time check the calendar and clock', async () => {
  const app = createApp({
    routes: [
      route.post('/day', { body: t.string({ format: 'date' }) }, (c) => c.body),
      route.post('/time', { body: t.string({ format: 'date-time' }) }, (c) => c.body),
    ],
  })
  for (const day of ['2026-13-01', '2026-02-30', '1900-02-29', '2026-04-31', '2026-01-00']) {
    const response = await http(app, '/day', json(day))
    assert.equal(response.status, 422, day)
    assert.equal((await response.json()).issues[0].message, 'must be a valid date')
  }
  assert.equal((await http(app, '/day', json('2000-02-29'))).status, 200)
  for (const time of [
    '2026-02-29T12:00:00Z',
    '2026-01-01T24:00:00Z',
    '2026-01-01T25:00:00Z',
    '2026-01-01T10:60:00Z',
    '2026-01-01T10:61:00Z',
    '2026-01-01T10:00:61Z',
    '2026-01-01T10:00:00+24:00',
    '2026-01-01T10:00:00+99:99',
    '2026-01-01T10:00:00-05:60',
    '2026-01-01T12:00:60Z',
  ]) {
    assert.equal((await http(app, '/time', json(time))).status, 422, time)
  }
  for (const time of [
    '2024-02-29T12:34:56.123456+07:00',
    '2016-12-31T23:59:60Z',
    '2016-12-31T18:59:60-05:00',
    '2017-01-01T05:29:60+05:30',
  ]) {
    assert.equal((await http(app, '/time', json(time))).status, 200, time)
  }
})
