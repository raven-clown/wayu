// Runs the published package in workerd, which runs Cloudflare Workers: a body, a stream, a 404.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, relative, resolve } from 'node:path'

const WORKER = `
import { createApp, route, t } from 'wayujs'
const app = createApp({
  routes: [
    route.post('/add', { body: { n: t.int() }, returns: { n: t.int() } }, (c) => ({ n: c.body.n, secret: 1 })),
    route.get('/count/:n', { params: { n: t.int() } }, async function* (c) {
      for (let i = 0; i < c.params.n; i++) yield i
    }),
  ],
})
export default { fetch: (request) => app.fetch(request) }
`

// The binary itself, not the script in .bin, so that kill() also stops it on Windows.
const { default: binary, version, compatibilityDate } = createRequire(import.meta.url)('workerd')
const port = await freePort()
writeFileSync('worker.js', WORKER)
writeFileSync('config.capnp', toConfig(port, compatibilityDate))
const workerd = spawn(binary, ['serve', 'config.capnp'], {
  stdio: ['ignore', 'inherit', 'inherit'],
})
// A stream that never ends must fail the check, not hang it.
const limit = () => AbortSignal.timeout(5_000)
const exited = new Promise((_, fail) => {
  workerd.once('exit', (code) => fail(new Error(`workerd stopped with code ${code}`)))
})
exited.catch(() => {})
try {
  const url = `http://127.0.0.1:${port}`
  await Promise.race([waitUntilUp(url), exited])
  const added = await fetch(`${url}/add`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ n: 2 }),
    signal: limit(),
  })
  assert.deepEqual(await added.json(), { n: 2 })
  const counted = await (await fetch(`${url}/count/3`, { signal: limit() })).text()
  const values = [...counted.matchAll(/^data: (\d+)$/gm)].map((match) => match[1])
  assert.deepEqual(values, ['0', '1', '2'])
  const missing = await fetch(`${url}/missing`, { signal: limit() })
  await missing.body?.cancel()
  assert.equal(missing.status, 404)
  console.log(version)
} finally {
  workerd.kill()
}

/** Lists the worker and the package files. The entry is named `wayujs`, as users import it. */
function toConfig(port, date) {
  const dist = resolve('node_modules', 'wayujs', 'dist')
  const modules = ['(name = "worker.js", esModule = embed "worker.js")']
  for (const file of readdirSync(dist, { recursive: true })) {
    if (!file.endsWith('.js')) continue
    const name = file === 'index.js' ? 'wayujs' : file.replaceAll('\\', '/')
    const path = relative('.', join(dist, file)).replaceAll('\\', '/')
    modules.push(`(name = "${name}", esModule = embed "${path}")`)
  }
  return `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .worker)],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")],
);
const worker :Workerd.Worker = (
  modules = [${modules.join(', ')}],
  compatibilityDate = "${date}",
);
`
}

function freePort() {
  return new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => done(port))
    })
  })
}

async function waitUntilUp(url) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) })
      await response.body?.cancel()
      return
    } catch {
      await new Promise((done) => setTimeout(done, 100))
    }
  }
  throw new Error('workerd did not start within 10 seconds')
}
