import { writeFileSync as w } from 'node:fs'
const N = +process.argv[2], G = 50, ids = [...Array(N).keys()], groups = [...Array(Math.ceil(N / G)).keys()].map((g) => ids.slice(g * G, g * G + G))
const cfg = JSON.stringify({ compilerOptions: { target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, skipLibCheck: true, noEmit: true, types: ['node'] }, files: ['types.ts'] })
for (const f of ['wayu', 'elysia1', 'elysia2', 'hono']) w(`${f}/tsconfig.json`, cfg)
w('wayu/types.ts', `import { createApp, route, t } from 'wayujs'; import { createClient } from 'wayujs/client'
${ids.map((i) => `const r${i} = route.post('/r${i}/:id', { params: { id: t.int() }, body: { name: t.string(), n${i}: t.int() }, returns: { id: t.int(), n${i}: t.int() } }, (c) => ({ id: c.params.id, n${i}: c.body.n${i} }))`).join('\n')}
const app = createApp({ routes: [${ids.map((i) => 'r' + i)}] }); const api = createClient<typeof app>('http://x')
export async function go() {
${ids.map((i) => `  { const r = await api['POST /r${i}/:id']({ params: { id: 1 }, body: { name: 'a', n${i}: 1 } }); if (r.data) { const x: number = r.data.n${i} } }`).join('\n')}
}`)
for (const [f, eden, flip] of [['elysia1', '@elysiajs/eden', 0], ['elysia2', '@elysia/eden', 1]]) w(`${f}/types.ts`, `import { Elysia, t } from 'elysia'; import { treaty } from '${eden}'
${groups.map((g, k) => `const g${k} = new Elysia()\n${g.map((i) => { const o = `{ params: t.Object({ id: t.Integer() }), body: t.Object({ name: t.String(), n${i}: t.Integer() }), response: t.Object({ id: t.Integer(), n${i}: t.Integer() }) }`, h = `({ params, body }) => ({ id: params.id, n${i}: body.n${i} })`; return `  .post('/r${i}/:id', ${flip ? o + ', ' + h : h + ', ' + o})` }).join('\n')}`).join('\n')}
const app = new Elysia()${groups.map((_, k) => `.use(g${k})`).join('')}; const api = treaty<typeof app>('http://x')
export async function go() {
${ids.map((i) => `  { const r = await api.r${i}({ id: 1 }).post({ name: 'a', n${i}: 1 }); if (r.data) { const x: number = r.data.n${i} } }`).join('\n')}
}`)
w('hono/types.ts', `import { Hono } from 'hono'; import { hc } from 'hono/client'; import { zValidator as v } from '@hono/zod-validator'; import * as z from 'zod'
${groups.map((g, k) => `const g${k} = new Hono()\n${g.map((i) => `  .post('/r${i}/:id', v('param', z.object({ id: z.coerce.number<string>().int() })), v('json', z.object({ name: z.string(), n${i}: z.int() })), (c) => c.json({ id: c.req.valid('param').id, n${i}: c.req.valid('json').n${i} }))`).join('\n')}`).join('\n')}
const app = new Hono()${groups.map((_, k) => `.route('/', g${k})`).join('')}; const api = hc<typeof app>('http://x')
export async function go() {
${ids.map((i) => `  { const r = await api.r${i}[':id'].$post({ param: { id: '1' }, json: { name: 'a', n${i}: 1 } }); if (r.ok) { const x: number = (await r.json()).n${i} } }`).join('\n')}
}`)
