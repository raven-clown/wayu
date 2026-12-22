import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { test } from 'node:test'
import { createApp, defineModule, route, serve } from '../src/index.ts'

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
