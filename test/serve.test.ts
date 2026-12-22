import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import { test } from 'node:test'
import { sleep } from '../src/base/promise.ts'
import { createApp, defineModule, route, serve, t } from '../src/index.ts'
import { listen } from '../src/runtime/listen.ts'
import { toNodeHandler } from '../src/runtime/node.ts'
import { until } from './support/until.ts'

test('probes, metrics and lifecycle order', async () => {
  const log: string[] = []
  let healthy = true
  const part = (name: string) =>
    defineModule(name, {
      start: () => {
        log.push(`+${name}`)
      },
      stop: () => {
        log.push(`-${name}`)
      },
      ready: () => healthy,
      routes: [route.get(`/${name}/:id`, () => 1)],
    })
  const server = await serve(createApp({ modules: [part('a'), part('b')] }), {
    port: 0,
    hostname: '127.0.0.1',
    signals: false,
    admin: { port: 45991, hostname: '127.0.0.1' },
  })
  const admin = (p: string) => fetch(`http://127.0.0.1:45991${p}`)
  assert.equal((await fetch(`${server.url}/a/1`)).status, 200)
  await fetch(`${server.url}/a/2`)
  await fetch(`${server.url}/wp-login.php`)
  assert.equal((await admin('/livez')).status, 200)
  assert.equal((await admin('/readyz')).status, 200)
  healthy = false
  assert.equal((await admin('/readyz')).status, 503)
  const text = await (await admin('/metrics')).text()
  assert.match(text, /count\{method="GET",route="\/a\/:id",status="200"\} 2/)
  assert.match(text, /route="none",status="404"/)
  assert.equal((await fetch(`${server.url}/metrics`)).status, 404)
  await server.close()
  assert.deepEqual(log, ['+a', '+b', '-b', '-a'])
  const bad = defineModule('bad', {
    start: () => {
      throw new Error('no db')
    },
  })
  await assert.rejects(
    serve(createApp({ modules: [part('a'), bad] }), { port: 0, signals: false }),
    /no db/,
  )
  assert.deepEqual(log.slice(4), ['+a', '-a'])
})

test('a bad request target, reply header or status gets an error reply and the server stays up', async () => {
  const errors: unknown[] = []
  const echo = (c: { search: string; set(name: string, value: string): void }) => {
    c.set('x-echo', decodeURIComponent(c.search))
    return 'ok'
  }
  const app = createApp({
    onError: (error) => void errors.push(error),
    routes: [
      route.get('/ok', () => 'ok'),
      route.get('/echo', echo),
      route.get('/slow-echo', async (c) => echo(c)),
      route.get('/status', (c) => {
        c.status = 99
        return 'x'
      }),
    ],
  })
  const server = await serve(app, { port: 0, hostname: '127.0.0.1', signals: false })
  const raw = (text: string) =>
    new Promise<string>((resolve, reject) => {
      let reply = ''
      const socket = connect(Number(new URL(server.url).port), '127.0.0.1', () =>
        socket.write(text),
      )
      socket.on('data', (chunk) => {
        reply += chunk
      })
      socket.on('close', () => resolve(reply))
      socket.on('error', reject)
    })
  try {
    // Node says 400. Bun reads the target its own way and finds no route.
    assert.match(
      await raw('GET http://[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'),
      /^HTTP\/1\.1 4\d\d /,
    )
    for (const path of ['/echo?%E0%B8%AA', '/echo?a%0Ab', '/slow-echo?%E0%B8%AA', '/status']) {
      const response = await fetch(server.url + path)
      assert.equal(response.status, 500, path)
      assert.equal((await response.json()).code, 'internal', path)
    }
    assert.equal(errors.length, 4)
    assert.equal(await (await fetch(`${server.url}/ok`)).text(), 'ok')
  } finally {
    await server.close()
  }
})

test('a Host header that is not a host gets a 400 where the request url is read', async () => {
  const errors: unknown[] = []
  const app = createApp({
    onError: (error) => void errors.push(error),
    routes: [route.get('/admin', (c) => c.req.url)],
  })
  const server = createServer(toNodeHandler(app))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const get = (host: string) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      request({ port, host: '127.0.0.1', path: '/admin', headers: { host } }, (response) => {
        let text = ''
        response.on('data', (chunk) => {
          text += chunk
        })
        response.on('end', () => resolve({ status: response.statusCode!, text }))
      })
        .on('error', reject)
        .end()
    })
  try {
    for (const host of ['a b', 'x/public?', 'u:p@evil', 'a:x', 'a:99999', '999.1.1.1'])
      assert.equal((await get(host)).status, 400, host)
    for (const host of ['example.com', 'my_app.local:8080', '[::1]:3000', '10.0.0.1'])
      assert.deepEqual(await get(host), { status: 200, text: `http://${host}/admin` })
    assert.deepEqual(errors, [])
  } finally {
    server.close()
  }
})

test('a reply that is already used, or cannot be sent, never stops the server or keeps old headers', async () => {
  const errors: unknown[] = []
  const shared = new Response('hello')
  let closed = 0
  const app = createApp({
    onError: (error) => void errors.push(error),
    routes: [
      route.get('/shared', () => shared),
      route.get('/broken', () => {
        const cancel = () => Promise.reject(new Error('cancel failed'))
        return new Response(new ReadableStream({ cancel }))
      }),
      route.get('/late', (c) => {
        c.set('content-encoding', 'gzip')
        c.after((reply) => {
          reply.headers['x-late'] = 'a\nb'
        })
        return 'ok'
      }),
      route.get('/slow', () => new Response(new ReadableStream({ cancel: () => void closed++ }))),
    ],
  })
  const handle = toNodeHandler(app)
  const server = createServer((input, out) => {
    out.setHeader('x-host', 'express')
    if (input.url === '/slow') out.writeHead(503).end('too slow')
    handle(input, out)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const get = (path: string, method = 'GET') =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { method })
  try {
    assert.equal(await (await get('/shared')).text(), 'hello')
    assert.equal((await get('/shared')).status, 500)
    assert.equal((await get('/shared', 'HEAD')).status, 200)
    assert.equal((await get('/broken', 'HEAD')).status, 200)
    const late = await get('/late')
    assert.equal(late.status, 500)
    assert.equal(late.statusText, 'Internal Server Error')
    assert.equal(late.headers.get('content-encoding'), null)
    assert.equal(late.headers.get('x-host'), 'express')
    assert.equal((await late.json()).code, 'internal')
    assert.equal(errors.length, 2)
    await get('/slow').catch(() => {})
    await until(() => errors.length === 3 && closed === 1)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('close cuts what is still open after the grace time, and modules always stop', async () => {
  const log: string[] = []
  let onAbort = () => {}
  const aborted = new Promise<void>((resolve) => {
    onAbort = resolve
  })
  const app = createApp({
    modules: [
      defineModule('feed', {
        routes: [
          route.get('/feed', async function* (c) {
            c.signal.addEventListener('abort', onAbort, { once: true })
            yield 1
            await aborted
          }),
          route.get('/slow', async () => {
            await sleep(100)
            return 'done'
          }),
        ],
        stop: () => void log.push('stopped'),
      }),
    ],
  })
  const start = () => serve(app, { port: 0, hostname: '127.0.0.1', signals: false, grace: 400 })

  const quick = await start()
  const slow = fetch(`${quick.url}/slow`).then((response) => response.text())
  await sleep(30)
  await quick.close()
  assert.equal(await slow, 'done')

  const server = await start()
  const stream = await fetch(`${server.url}/feed`)
  const reader = stream.body!.getReader()
  await reader.read()
  const half = connect(Number(new URL(server.url).port), '127.0.0.1', () =>
    half.write('GET /slow HTTP/1.1\r\nHost: x\r\n'),
  )
  half.on('error', () => {})
  await sleep(30)
  const from = performance.now()
  await server.close()
  const took = performance.now() - from
  assert.ok(took >= 350 && took < 3_000, `${took} ms`)
  assert.deepEqual(log, ['stopped', 'stopped'])
  await aborted
  await reader.read().catch(() => {})
})

test('close waits for a slow request when the grace time has no end', async () => {
  const slow = route.get('/slow', async () => {
    await sleep(150)
    return 'done'
  })
  const options = { port: 0, hostname: '127.0.0.1', signals: false, grace: Infinity }
  const server = await serve(createApp({ routes: [slow] }), options)
  const text = fetch(`${server.url}/slow`).then((response) => response.text())
  await sleep(30)
  await server.close()
  assert.equal(await text, 'done')
})

test('the url of a server on an IPv6 address works', async () => {
  const app = createApp({ routes: [route.get('/', () => 'ok')] })
  // Only Windows also opens a port on an address in brackets.
  for (const hostname of process.platform === 'win32' ? ['::1', '[::1]'] : ['::1']) {
    const server = await serve(app, { port: 0, hostname, signals: false })
    assert.equal(await (await fetch(server.url)).text(), 'ok', hostname)
    await server.close()
  }
})

test('a closed server stops listening for signals', async () => {
  const count = () => process.listenerCount('SIGTERM') + process.listenerCount('SIGINT')
  const before = count()
  const server = await serve(createApp({ routes: [] }), { port: 0, hostname: '127.0.0.1' })
  assert.equal(count(), before + 2)
  await server.close()
  assert.equal(count(), before)
})

test('a body that something else already read is an error, not a wait without end', async () => {
  const errors: unknown[] = []
  const handle = toNodeHandler(
    createApp({
      routes: [route.post('/', { body: { a: t.int() } }, (c) => c.body)],
      onError: (error) => void errors.push(error),
    }),
  )
  const server = createServer(async (input, out) => {
    for await (const _ of input);
    handle(input, out)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as AddressInfo
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      signal: AbortSignal.timeout(2_000),
    })
    assert.equal(response.status, 500)
    assert.match(String(errors[0]), /Something read the request body/)
  } finally {
    server.close()
  }
})

test('Bun always has a limit for a quiet connection', async () => {
  let fetchOnBun: any
  const serveFake = (options: any) => {
    fetchOnBun = options.fetch
    return { port: 1 }
  }
  const limitsOf = async (path: string) => {
    const limits: number[] = []
    const timeout = (_: Request, seconds: number) => void limits.push(seconds)
    const response = await fetchOnBun(new Request(`http://x${path}`), { timeout })
    await response.body?.cancel()
    return limits
  }
  const app = createApp({
    routes: [
      route.get('/sync', () => 'ok'),
      route.get('/async', async () => 'ok'),
      route.get('/stream', async function* () {
        yield 1
      }),
      route.get('/response', async () => new Response(new ReadableStream())),
    ],
  })
  const world = globalThis as any
  const { Bun } = world
  const { serve: realServe } = Bun ?? {}
  if (Bun) Bun.serve = serveFake
  else world.Bun = { serve: serveFake }
  try {
    await listen(app, 0)
  } finally {
    if (Bun) Bun.serve = realServe
    else delete world.Bun
  }
  assert.deepEqual(await limitsOf('/sync'), [])
  assert.deepEqual(await limitsOf('/async'), [255, 10])
  assert.deepEqual(await limitsOf('/stream'), [255])
  assert.deepEqual(await limitsOf('/response'), [255])
})
