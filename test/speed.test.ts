import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Plain JavaScript without types, so the paths are not literal.
const load = (file: string) => import(new URL(`../benchmarks/${file}`, import.meta.url).href)
const { check, report } = await load('compare.mjs')
const { table } = await load('table.mjs')

type Times = number | { core: number; web: number; node: number }
/** One run of overhead.mjs. A number is the time for each path. */
const run = (us: Times) => [
  { case: 'GET', ...(typeof us === 'number' ? { core: us, web: us, node: us } : us) },
]
/** Gives the prepared measurements one by one and counts them. */
function measured(...results: { main: Times[]; branch: Times[] }[]) {
  const left = results.map(({ main, branch }) => ({ main: main.map(run), branch: branch.map(run) }))
  const measure = () => {
    measure.calls++
    return left.shift()
  }
  measure.calls = 0
  return measure
}
const names = (result: { slower: { name: string }[] }) => result.slower.map((line) => line.name)

test('a branch that is slower twice in a row fails, on each path', () => {
  const measure = measured({ main: [1, 1.2], branch: [1.3, 1.1] }, { main: [1], branch: [1.1] })
  assert.deepEqual(names(check(measure)), ['GET core', 'GET web', 'GET node'])
  assert.equal(measure.calls, 2)
})

test('a branch that is slower only once passes', () => {
  const result = check(measured({ main: [1], branch: [1.2] }, { main: [1], branch: [1.01] }))
  assert.deepEqual(names(result), [])
})

test('a path has to be slower both times, not one path after another', () => {
  const [core, web] = [
    { core: 2, web: 1, node: 1 },
    { core: 1, web: 2, node: 1 },
  ]
  const result = check(measured({ main: [1], branch: [core] }, { main: [1], branch: [web] }))
  assert.deepEqual(names(result), [])
})

test('a branch that is as fast, faster or less than 5% slower is measured once', () => {
  for (const branch of [5, 10, 10.4]) {
    const measure = measured({ main: [10], branch: [branch] })
    assert.deepEqual(names(check(measure)), [])
    assert.equal(measure.calls, 1)
  }
})

test('slow runs of the branch or one lucky run of main do not count', () => {
  const busy = { main: [1, 1, 1], branch: [9, 1, 9] }
  const lucky = { main: [1, 0.8, 1], branch: [1, 1, 1] }
  for (const result of [busy, lucky]) assert.deepEqual(names(check(measured(result))), [])
})

test('a few nanoseconds do not count, however large the percentage', () => {
  const measure = measured({ main: [0.04], branch: [0.08] })
  assert.deepEqual(names(check(measure)), [])
})

test('the report shows every line and marks the slower ones', () => {
  const slow = { main: [1], branch: [1.5] }
  const text = report(check(measured(slow, slow)))
  assert.match(text, /\| GET core \| 1\.000 \| 1\.500 \| \+50\.0% \| slower \|/)
  const same = report(check(measured({ main: [2], branch: [1] })))
  assert.match(same, /\| GET node \| 2\.000 \| 1\.000 \| -50\.0% \| {2}\|/)
})

test('the load table shows the middle run and keeps errors visible', () => {
  const lines = [
    ...['100', '900', '300'].map((n) => `node text main ${n}`),
    ...['100.4', '200.6', '150'].map((n) => `node text branch ${n}`),
    'node get main 50',
    // What run.sh prints when one of three runs had bad replies.
    ...['node get branch ERR', '100.50', 'node get branch 100', 'node get branch 200'],
    'node post main ',
  ]
  assert.deepEqual(table(lines.join('\n')).split('\n'), [
    '| node | text | get | post |',
    '|---|--:|--:|--:|',
    '| main | 300 | 50 | failed |',
    '| branch | 150 | failed | failed |',
  ])
})

const folder = mkdtempSync(join(tmpdir(), 'wayu-speed-'))
after(() => rmSync(folder, { recursive: true, maxRetries: 3 }))
// Bun stops a test after 5 seconds, and starting many processes can be slow.
const timeout = 30_000

/** Writes a `dist` folder that overhead.mjs can load. */
function build(name: string, index: string, onNode = '') {
  const dist = join(folder, name)
  mkdirSync(join(dist, 'runtime'), { recursive: true })
  writeFileSync(join(dist, 'package.json'), '{ "type": "module" }')
  writeFileSync(join(dist, 'index.js'), index)
  const handler = `export const toNodeHandler = () => (input, out) => { ${onNode} }`
  writeFileSync(join(dist, 'runtime/node.js'), handler)
  return dist
}
/** Runs a script of the benchmarks as CI does. */
function runScript(file: string, ...args: string[]) {
  const script = fileURLToPath(new URL(`../benchmarks/${file}`, import.meta.url))
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
}

test('the command fails for a slower branch, and only for that', { timeout }, () => {
  const timed = (name: string, us: number) =>
    build(name, `console.log(${JSON.stringify(JSON.stringify(run(us)))})\nprocess.exit()`)
  const [fast, slow] = [timed('fast', 1), timed('slow', 2)]
  const worse = runScript('compare.mjs', fast, slow, process.execPath)
  assert.match(worse.stdout, /\| GET core \| 1\.000 \| 2\.000 \| \+100\.0% \| slower \|/)
  assert.equal(worse.status, 1)
  const better = runScript('compare.mjs', slow, fast, process.execPath)
  assert.match(better.stdout, /\| GET core \| 2\.000 \| 1\.000 \| -50\.0% \| {2}\|/)
  assert.equal(better.status, 0)
})

test('a build that gives a wrong reply is refused, on each path', { timeout }, () => {
  const good = { core: 'hi', web: 'hi', node: 'hi', status: 200 }
  const refused = (name: string, replies: Partial<typeof good>) => {
    const { core, web, node, status } = { ...good, ...replies }
    const broken = build(
      name,
      `const reply = ${JSON.stringify({ status, body: core })}
      export const createApp = () => ({ handle: () => reply, fetch: () => new Response('${web}') })
      export const route = { get() {}, post() {} }
      export const t = { object() {}, int() {}, string() {}, array() {} }`,
      `out.writeHead(200); out.end('${node}')`,
    )
    const result = runScript('overhead.mjs', broken, '--json')
    assert.equal(result.status, 1)
    return result.stderr
  }
  assert.match(refused('status', { status: 404 }), /Text core gave a wrong reply: 404 hi/)
  assert.match(refused('core', { core: 'no' }), /Text core gave a wrong reply: 200 no/)
  assert.match(refused('web', { web: 'no' }), /Text web gave a wrong reply: 200 no/)
  assert.match(refused('node', { node: 'no' }), /Text node gave a wrong reply: 200 no/)
})
