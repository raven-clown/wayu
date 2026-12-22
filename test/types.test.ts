// Checked by `tsc`. Every @ts-expect-error fails the build if the mistake is ever allowed.

import * as z from 'zod'
import { createClient } from '../src/client/client.ts'
import { createApp, group, middleware, route, serve, t } from '../src/index.ts'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <_T extends true>() => {}

const User = t.object({ id: t.int(), name: t.string(), nick: t.optional(t.string()) })
const auth = middleware({ errors: { unauthorized: 401 } }, (c) => {
  if (!c.header('authorization')) throw c.fail('unauthorized')
  // @ts-expect-error not declared
  c.fail('nope')
  return { user: { id: 1, role: 'admin' as 'admin' | 'member' } }
})
const admin = middleware({ use: [auth], errors: { forbidden: 403 } }, (c) => {
  same<Equal<typeof c.user.role, 'admin' | 'member'>>()
  if (c.user.role !== 'admin') throw c.fail('forbidden')
})
const sometimes = middleware((c) => (c.header('x') ? { trace: 'a' } : undefined))

const getUser = route.get(
  '/users/:id',
  {
    params: { id: t.int() },
    query: { full: t.optional(t.boolean(), false), tag: t.optional(t.array(t.string())) },
    returns: User,
    errors: { not_found: 404 },
  },
  (c) => {
    same<Equal<typeof c.params, { id: number }>>()
    same<Equal<typeof c.query, { full: boolean; tag?: string[] | undefined }>>()
    if (c.params.id > 9) throw c.fail('not_found')
    return { id: c.params.id, name: 'a' }
  },
)
const create = route
  .with(admin)
  .post('/users', { body: { name: t.string(), email: z.email() } }, async (c) => {
    same<Equal<typeof c.body, { name: string; email: string }>>()
    return { id: c.user.id, at: new Date() }
  })
const plain = route.with(sometimes).get('/plain/:a/*', (c) => {
  same<Equal<typeof c.params, { a: string; '*': string }>>()
  same<Equal<typeof c.trace, string | undefined>>()
  return c.params.a
})
const feed = route.get('/feed', async function* () {
  yield { n: 1 }
})

// @ts-expect-error wrong reply type
route.get('/x', { returns: User }, () => ({ id: 'one', name: 'a' }))
// @ts-expect-error ":uid" is not in the path
route.get('/x/:id', { params: { uid: t.int() } }, () => 1)

const item = route.get('/items/:id', { params: { id: t.int() } }, (c) => c.params.id)
const list = route.get('/items', () => [1])
const tenant = group('/t/:tenant', [item, group('/in/:area', [list])])
const app = createApp({ routes: [getUser, group('/v1', [create, plain]), feed, tenant] })
const api = createClient<typeof app>('http://x')

const limit = middleware({ errors: { too_many: 429 } }, () => {})
const limited = createApp({ use: [limit, auth], routes: [feed] })
const limitedApi = createClient<typeof limited>('http://x')
export const start = () => serve(limited)

export async function codesOfTheWholeApp() {
  const { error } = await limitedApi['GET /feed']()
  if (error)
    same<
      Equal<
        typeof error.code,
        | 'too_many'
        | 'unauthorized'
        | 'invalid_request'
        | 'too_large'
        | 'internal'
        | 'network'
        | 'bad_response'
      >
    >()
}

export async function paramsInAPrefix() {
  await api['GET /t/:tenant/items/:id']({ params: { tenant: 'acme', id: 7 } })
  await api['GET /t/:tenant/in/:area/items']({ params: { tenant: 'acme', area: 'eu' } })
  // @ts-expect-error the param of the prefix is missing
  await api['GET /t/:tenant/items/:id']({ params: { id: 7 } })
  // @ts-expect-error params are required
  await api['GET /t/:tenant/in/:area/items']()
  // @ts-expect-error wrong type
  await api['GET /t/:tenant/items/:id']({ params: { tenant: 'acme', id: 'x' } })
}

export async function client() {
  const a = await api['GET /users/:id']({ params: { id: 1 }, query: { tag: ['a'] } })
  if (a.error)
    same<
      Equal<
        typeof a.error.code,
        'not_found' | 'invalid_request' | 'too_large' | 'internal' | 'network' | 'bad_response'
      >
    >()
  else same<Equal<typeof a.data, { id: number; name: string; nick?: string | undefined }>>()
  const b = await api['POST /v1/users']({ body: { name: 'a', email: 'b' } })
  if (b.error) {
    if (b.error.code === 'forbidden' || b.error.code === 'unauthorized') return
  } else same<Equal<typeof b.data, { id: number; at: string }>>()
  const { data } = await api['GET /feed']()
  if (data) for await (const item of data) same<Equal<typeof item, { n: number }>>()
  // @ts-expect-error unknown path
  await api['GET /nope']()
  // @ts-expect-error params are required
  await api['GET /users/:id']()
  // @ts-expect-error wrong type
  await api['GET /users/:id']({ params: { id: 'x' } })
  // @ts-expect-error wrong method
  await api['POST /feed']()
}
