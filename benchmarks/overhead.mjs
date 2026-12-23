// Time Wayu needs per request, without a network. Lower is better.
//   npm run build && node benchmarks/overhead.mjs [dist folder] [--json]
// core: app.handle. web: app.fetch as Bun, Deno and Workers call it, see benchmarks/README.md.
// node: the Node handler with stand-in req and res.
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const isJson = process.argv.includes('--json')
const folder = process.argv.slice(2).find((arg) => arg !== '--json')
const dist = folder
  ? pathToFileURL(resolve(folder)).href
  : new URL('../dist', import.meta.url).href
const { createApp, route, t } = await import(`${dist}/index.js`)
const { toNodeHandler } = await import(`${dist}/runtime/node.js`)

const ROUNDS = Number(process.env.ROUNDS ?? 8)
const CALLS = 100_000
const User = t.object({ id: t.int(), name: t.string() })
const NewUser = { name: t.string(), age: t.int(), tags: t.array(t.string()) }

const app = createApp({
  routes: [
    route.get('/', () => 'hi'),
    route.get(
      '/users/:id',
      { params: { id: t.int() }, query: { name: t.string() }, returns: User },
      (c) => ({ id: c.params.id, name: c.query.name }),
    ),
    route.post('/users', { body: NewUser, returns: User }, (c) => ({
      id: c.body.age,
      name: c.body.name,
    })),
  ],
})
const handleOnNode = toNodeHandler(app)

const JSON_TEXT = '{"name":"Somchai","age":30,"tags":["a","b","c"]}'
const bytes = new TextEncoder().encode(JSON_TEXT)
const CASES = [
  { name: 'Text', method: 'GET', target: '/', reply: 'hi' },
  { name: 'GET', method: 'GET', target: '/users/7?name=a', reply: '{"id":7,"name":"a"}' },
  { name: 'POST', method: 'POST', target: '/users', reply: '{"id":30,"name":"Somchai"}' },
]

const rows = []
for (const one of CASES) {
  await checkReplies(one)
  const core = await best(() => app.handle(toSource(one)))
  const request = await best(() => toRequest(one))
  const web = (await best(() => readAll(app.fetch(toRequest(one))))) - request
  const node = await best(() => runOnNode(one))
  rows.push({ case: one.name, core, web, node })
}
if (isJson) console.log(JSON.stringify(rows))
else print()

function print() {
  console.log(`${typeof Bun === 'undefined' ? `Node ${process.version}` : `Bun ${Bun.version}`}`)
  console.log('microseconds per request: core / web / node')
  for (const row of rows) {
    const cells = [row.core, row.web, row.node].map((value) => value.toFixed(2).padStart(6))
    console.log(`${row.case.padEnd(5)} ${cells.join(' ')}`)
  }
}

/** An error reply is quick to make, so a broken build would look fast. */
async function checkReplies(one) {
  const replies = {
    core: await app.handle(toSource(one)),
    web: await app.fetch(toRequest(one)),
    node: await runOnNode(one),
  }
  for (const [path, { status, body }] of Object.entries(replies)) {
    const text = await new Response(body).text()
    if (status === 200 && text === one.reply) continue
    throw new Error(`${one.name} ${path} gave a wrong reply: ${status} ${text}`)
  }
}

/** The best of several rounds, in microseconds per call. */
async function best(call) {
  let fastest = Number.POSITIVE_INFINITY
  for (let round = 0; round < ROUNDS; round++) {
    const start = performance.now()
    for (let i = 0; i < CALLS; i++) {
      const result = call()
      if (result instanceof Promise) await result
    }
    fastest = Math.min(fastest, (performance.now() - start) / CALLS)
  }
  return fastest * 1000
}

function toSource({ method, target }) {
  return {
    method,
    target,
    header: (name) => (name === 'content-type' ? 'application/json' : null),
    bytes: async () => bytes,
  }
}

function toRequest({ method, target }) {
  const isPost = method === 'POST'
  return new Request(`http://localhost${target}`, {
    method,
    headers: isPost ? { 'content-type': 'application/json' } : {},
    body: isPost ? JSON_TEXT : null,
  })
}

async function readAll(response) {
  await (await response).arrayBuffer()
}

/** Calls the Node handler with objects that act like Node's own, and waits for the reply. */
function runOnNode({ method, target }) {
  const isPost = method === 'POST'
  const headers = isPost
    ? { host: 'localhost', 'content-type': 'application/json', 'content-length': `${bytes.length}` }
    : { host: 'localhost' }
  const input = Object.assign(new EventEmitter(), {
    method,
    url: target,
    headers,
    rawHeaders: Object.entries(headers).flat(),
    socket: { remoteAddress: '127.0.0.1' },
    complete: !isPost,
    pause() {},
  })
  return new Promise((done) => {
    let status = 0
    const out = Object.assign(new EventEmitter(), {
      destroyed: false,
      writableFinished: false,
      writeHead(code) {
        status = code
      },
      write: () => true,
      end: (body) => done({ status, body }),
      destroy: () => done({ status, body: 'cut short' }),
    })
    handleOnNode(input, out)
    // The routes here have no async middleware, so the body is read before this runs.
    if (isPost) {
      input.emit('data', bytes)
      input.complete = true
      input.emit('end')
    }
  })
}
