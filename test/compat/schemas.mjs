// Uses one schema library through Standard Schema: node schemas.mjs zod
import assert from 'node:assert/strict'
import { createApp, route } from 'wayujs'

const name = process.argv[2]
const library = await import(name)
const build = {
  zod: ({ z }) => z.object({ n: z.number().min(3) }),
  valibot: (v) => v.object({ n: v.pipe(v.number(), v.minValue(3)) }),
  arktype: ({ type }) => type({ n: 'number >= 3' }),
}
const body = build[name](library)
const app = createApp({ routes: [route.post('/', { body }, (c) => c.body)] })
const post = (value) =>
  app.fetch(
    new Request('http://x/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(value),
    }),
  )
assert.deepEqual(await (await post({ n: 5 })).json(), { n: 5 })
const bad = await post({ n: 1 })
assert.equal(bad.status, 422)
assert.deepEqual((await bad.json()).issues[0].path, ['n'])
console.log('ok')
