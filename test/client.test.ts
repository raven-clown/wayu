import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { createClient } from '../src/client/client.ts'
import { createApp, route, serve, t } from '../src/index.ts'
import { createSample } from './support/sample-app.ts'
import { until } from './support/until.ts'

async function exercise(
  api: ReturnType<typeof createClient<ReturnType<typeof createSample>['app']>>,
) {
  assert.equal((await api['GET /v1']()).data, 'index')
  assert.deepEqual((await api['GET /v1/users/:id']({ params: { id: 3 } })).data, { id: 3 })
  const missing = await api['GET /v1/users/:id']({ params: { id: 10 } })
  assert.equal(missing.error?.code, 'not_found')
  assert.equal(missing.status, 404)
  const echo = await api['POST /v1/echo']({ body: { text: 'h\u00e9llo' } })
  assert.equal(echo.status, 201)
  assert.deepEqual(echo.data, { text: 'h\u00e9llo' })
  assert.equal(
    (await api['POST /v1/echo']({ body: { text: 'x'.repeat(2000) } })).error?.code,
    'too_large',
  )
  assert.equal((await api['GET /v1']()).data, 'index')
  const list: number[] = []
  for await (const x of (await api['GET /v1/count/:n']({ params: { n: 3 } })).data!) list.push(x.i)
  assert.deepEqual(list, [0, 1, 2])
  await assert.rejects(async () => {
    for await (const _ of (await api['GET /v1/break']()).data!);
  }, /Something went wrong/)
  assert.equal((await api['GET /v1/raw']()).data, 'GET /v1/raw')
}

test('client, in process', async () => {
  await exercise(createClient(createSample().app))
})

test('client, over a real server, and a closed stream stops the handler', async () => {
  const { app, closed } = createSample()
  const server = await serve(app, { port: 0, hostname: '127.0.0.1' })
  try {
    const api = createClient<typeof app>(server.url)
    await exercise(api)
    const before = closed()
    for await (const _ of (await api['GET /v1/count/:n']({ params: { n: 100000 } })).data!) break
    for (let i = 0; i < 100 && closed() === before; i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(closed(), before + 1)
  } finally {
    await server.close()
  }
  const failed = await createClient<typeof app>('http://127.0.0.1:1')['GET /v1']()
  assert.equal(failed.error?.code, 'network')
  assert.ok(failed.headers instanceof Headers)
  assert.deepEqual([...failed.headers.entries()], [])
})

test('client: timeout and retries, never for POST', async () => {
  let calls = 0
  const app = createApp({
    routes: [
      route.get('/slow', async () => {
        await new Promise((r) => setTimeout(r, 200))
        return 1
      }),
      route.get('/flaky', { errors: { busy: 503 } }, (c) => {
        if (++calls < 3) throw c.fail('busy')
        return calls
      }),
      route.post('/flaky', { errors: { busy: 503 } }, (c) => {
        calls++
        throw c.fail('busy')
      }),
    ],
  })
  const slow = await createClient(app, { timeout: 20 })['GET /slow']()
  assert.equal(slow.error?.code, 'network')
  assert.match(slow.error!.detail!, /No answer within 20 ms/)
  assert.equal((await createClient(app, { retries: 2 })['GET /flaky']()).data, 3)
  calls = 0
  assert.equal((await createClient(app, { retries: 2 })['POST /flaky']()).error?.code, 'busy')
  assert.equal(calls, 1)
})

test('client: a signal that is already aborted sends nothing and leaves no stray rejection', async () => {
  let calls = 0
  const app = createApp({ routes: [route.post('/work', () => ++calls)] })
  const stray: unknown[] = []
  const onStray = (reason: unknown) => void stray.push(reason)
  process.on('unhandledRejection', onStray)
  const server = await serve(app, { port: 0, hostname: '127.0.0.1', signals: false })
  try {
    for (const api of [createClient(app), createClient<typeof app>(server.url)]) {
      const result = await api['POST /work']({ signal: AbortSignal.abort() })
      assert.equal(result.error?.code, 'network')
    }
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(calls, 0)
    assert.deepEqual(stray, [])
  } finally {
    process.off('unhandledRejection', onStray)
    await server.close()
  }
})

test('client: a path param cannot climb out of its route', async () => {
  const seen: string[] = []
  const app = createApp({
    routes: [
      route.get('/files/:name', (c) => c.params.name),
      route.get('/files/*', (c) => c.params['*']),
    ],
  })
  const fetcher = (request: Request) => {
    seen.push(new URL(request.url).pathname)
    return app.fetch(request)
  }
  const api = createClient(app, { fetch: fetcher })
  for (const name of ['..', '.']) {
    const result = await api['GET /files/:name']({ params: { name } })
    assert.equal(result.error?.code, 'network')
    assert.match(result.error!.detail!, /cannot be "\." or "\.\."/)
  }
  const climbed = await api['GET /files/*']({ params: { '*': 'a/../../admin' } })
  assert.equal(climbed.error?.code, 'network')
  assert.deepEqual(seen, [])
  assert.equal((await api['GET /files/:name']({ params: { name: '..a' } })).data, '..a')
})

test('client: every retry sends the whole body', async () => {
  const bodies: string[] = []
  // A copy of a request can lose its body when the garbage collector runs between two tries.
  const { Bun } = globalThis as any
  if (!Bun) setFlagsFromString('--expose-gc')
  const collect: () => void = Bun ? () => Bun.gc(true) : runInNewContext('gc')
  const app = createApp({
    routes: [route.put('/doc', { body: { text: t.string() } }, (c) => c.body)],
  })
  const api = createClient<typeof app>('http://x', {
    retries: 2,
    fetch: async (request: Request) => {
      bodies.push(await request.text())
      setTimeout(collect, 5)
      return new Response(null, { status: bodies.length < 3 ? 503 : 204 })
    },
  })
  assert.equal((await api['PUT /doc']({ body: { text: 'hello' } })).status, 204)
  assert.deepEqual(bodies, Array(3).fill('{"text":"hello"}'))
})

test('client: a wrong URL fails at once, without a retry', async () => {
  let calls = 0
  const fetch = () => {
    calls++
    return new Response()
  }
  const api = createClient<any>('http://[', { retries: 5, fetch }) as any
  const start = performance.now()
  assert.equal((await api['GET /']()).error.code, 'network')
  assert.equal(calls, 0)
  assert.ok(performance.now() - start < 500)
})

test('client: a header of one call replaces the shared one, in any letter case', async () => {
  const app = createApp({ routes: [route.get('/', (c) => c.header('authorization'))] })
  const api = createClient(app, { headers: { Authorization: 'shared' } })
  assert.equal((await api['GET /']()).data, 'shared')
  assert.equal((await api['GET /']({ headers: { authorization: 'own' } })).data, 'own')
  // Plain JavaScript often gives these when there is no token.
  for (const none of [null, false, ''] as any[]) {
    const { status } = await createClient(app, { headers: () => none })['GET /']({ headers: none })
    assert.equal(status, 200)
  }
})

test('client: a connection that breaks halfway is a network error, a broken body is not', async () => {
  const server = createServer((request, response) => {
    const status = request.url === '/failed' ? 500 : 200
    response.writeHead(status, { 'content-type': 'application/json', 'content-length': '20' })
    if (request.url === '/broken') return void response.end('{"half":'.padEnd(20))
    response.write('{"half":')
    setTimeout(() => response.destroy(), 20)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as AddressInfo
    const api = createClient<any>(`http://127.0.0.1:${port}`) as any
    const cut = await api['GET /cut']()
    assert.equal(cut.error.code, 'network')
    assert.equal(cut.status, 0)
    const broken = await api['GET /broken']()
    assert.equal(broken.error.code, 'bad_response')
    assert.equal(broken.status, 200)
    assert.equal((await api['GET /failed']()).status, 500)
  } finally {
    server.close()
  }
})

test('client, in process: timeout and abort also stop a reply that has started', async () => {
  let stopped = 0
  const app = createApp({
    routes: [
      route.get('/stuck', () => new Response(new ReadableStream({}))),
      route.get('/ticks', async function* () {
        try {
          for (let i = 0; ; i++) {
            yield i
            await new Promise((resolve) => setTimeout(resolve, 1))
          }
        } finally {
          stopped++
        }
      }),
    ],
  })
  const stuck = await createClient(app, { timeout: 20 })['GET /stuck']()
  assert.equal(stuck.error?.code, 'network')
  assert.match(stuck.error!.detail!, /No answer within 20 ms/)
  const abort = new AbortController()
  const ticks = await createClient(app)['GET /ticks']({ signal: abort.signal })
  await assert.rejects(async () => {
    for await (const i of ticks.data!) {
      if (i === 3) abort.abort(new Error('enough'))
      assert.ok(i < 1000, 'the stream must stop')
    }
  }, /enough/)
  await until(() => stopped === 1)
})
