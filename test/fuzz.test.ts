import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import * as fc from 'fast-check'
import { createApp, route, t } from '../src/index.ts'
import { http, json } from './support/http.ts'

// Random input finds the cases nobody writes by hand. A 500 means a bug, so onError fails the test.
// FUZZ_RUNS raises the number of cases: the weekly Fuzz workflow uses many more.
// The seed is new each run. A failure prints its seed and path, so the case can be replayed.
fc.configureGlobal({ numRuns: Number(process.env.FUZZ_RUNS) || 100 })
const unexpected: unknown[] = []
beforeEach(() => {
  unexpected.length = 0
})
const app = createApp({
  onError: (error: unknown) => void unexpected.push(error),
  routes: [
    route.get('/p/:value', (c) => ({ value: c.params.value })),
    route.get('/a/:x/b/:y', (c) => [c.params.x, c.params.y]),
    route.get('/files/*', () => 'file'),
    route.get(
      '/q',
      { query: { page: t.optional(t.int({ min: 1 })), tag: t.optional(t.array(t.string())) } },
      (c) => c.query,
    ),
    route.post(
      '/b',
      { body: { name: t.string({ max: 20 }), n: t.int({ min: 0 }) } },
      (c) => c.body,
    ),
  ],
})
const ok = (status: number) =>
  assert.ok(status < 500, `status ${status}: ${String(unexpected.at(-1))}`)

test('fuzz: any encoded text comes back as the same path param', async () => {
  const text = fc.string({ unit: 'grapheme', minLength: 1 }).filter((s) => s !== '.' && s !== '..')
  await fc.assert(
    fc.asyncProperty(text, async (value) => {
      const response = await http(app, `/p/${encodeURIComponent(value)}`)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { value })
    }),
  )
})

test('fuzz: any path, even with broken percent signs, never fails the server', async () => {
  const broken = fc.constantFrom('%', '%z', '%zz', '%c3', '%e0%80', '%ff', '%%')
  const part = fc.oneof(fc.stringMatching(/^[a-z0-9%.~_-]{0,8}$/), broken)
  const path = fc.oneof(
    fc.tuple(fc.constant('p'), part),
    fc.tuple(fc.constant('a'), part, fc.constant('b'), part),
    fc.tuple(fc.constant('files'), part, part),
    fc.array(fc.oneof(part, fc.constantFrom('p', 'a', 'b', 'files', 'q')), { maxLength: 5 }),
  )
  await fc.assert(
    fc.asyncProperty(path, async (parts) => {
      ok((await http(app, `/${parts.join('/')}`)).status)
    }),
  )
  assert.deepEqual(unexpected, [])
})

test('fuzz: any query string gives 200 or 422, never a crash', async () => {
  const pair = fc.tuple(
    fc.constantFrom('page', 'tag', 'x', ''),
    fc.string({ unit: 'grapheme', maxLength: 6 }),
  )
  await fc.assert(
    fc.asyncProperty(fc.array(pair, { maxLength: 6 }), async (pairs) => {
      const search = new URLSearchParams(pairs).toString()
      const { status } = await http(app, `/q?${search}`)
      assert.ok(status === 200 || status === 422, `status ${status} for ?${search}`)
    }),
  )
  assert.deepEqual(unexpected, [])
})

test('fuzz: any JSON body is checked, and a valid one comes back the same', async () => {
  await fc.assert(
    fc.asyncProperty(fc.jsonValue(), async (body) => {
      const { status } = await http(app, '/b', json(body))
      assert.ok(status === 200 || status === 422, `status ${status} for ${JSON.stringify(body)}`)
    }),
  )
  const valid = fc.record({ name: fc.string({ maxLength: 20 }), n: fc.nat() })
  await fc.assert(
    fc.asyncProperty(valid, async (body) => {
      const response = await http(app, '/b', json(body))
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { ...body })
    }),
  )
  assert.deepEqual(unexpected, [])
})
