import assert from 'node:assert/strict'
import { test } from 'node:test'

// Plain JavaScript without types, so the paths are not literal.
const load = (file: string) => import(new URL(`../benchmarks/${file}`, import.meta.url).href)
const { check, report } = await load('compare.mjs')
const { table } = await load('table.mjs')

/** One run of overhead.mjs, with the same time for each path. */
const run = (us: number) => [{ case: 'GET', core: us, web: us, node: us }]
/** Gives the prepared measurements one by one and counts them. */
function measured(...results: { main: number[]; branch: number[] }[]) {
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

test('a branch that is as fast or faster is measured once', () => {
  for (const branch of [0.5, 1, 1.04]) {
    const measure = measured({ main: [1], branch: [branch] })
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
    'node get branch 60 ERR',
    'node post main ',
  ]
  assert.deepEqual(table(lines.join('\n')).split('\n'), [
    '| node | text | get | post |',
    '|---|--:|--:|--:|',
    '| main | 300 | 50 | failed |',
    '| branch | 150 | failed | failed |',
  ])
})
