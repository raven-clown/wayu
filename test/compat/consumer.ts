// Compiled against the published types with every supported TypeScript.
import {
  createApp,
  createBus,
  defineModule,
  event,
  memoryBroker,
  middleware,
  on,
  route,
  t,
} from 'wayujs'
import { createClient } from 'wayujs/client'
import { redisBroker } from 'wayujs/redis'

const auth = middleware({ errors: { unauthorized: 401 } }, (c) => {
  if (!c.header('authorization')) throw c.fail('unauthorized')
  return { user: { id: 1 } }
})
const getUser = route
  .with(auth)
  .get(
    '/users/:id',
    { params: { id: t.int() }, returns: { id: t.int() }, errors: { not_found: 404 } },
    (c) => {
      if (c.params.id > c.user.id) throw c.fail('not_found')
      return { id: c.params.id }
    },
  )
const Paid = event('paid', { id: t.string() })
const billing = defineModule('billing', {
  routes: [getUser],
  consumers: [on(Paid, (e) => e.id.length)],
})
const app = createApp({ modules: [billing], bus: createBus(memoryBroker()) })

export const broker = redisBroker
export async function read(): Promise<number | 'not_found' | 'other'> {
  const { data, error } = await createClient<typeof app>('http://x')['GET /users/:id']({
    params: { id: 1 },
  })
  if (error) return error.code === 'not_found' ? 'not_found' : 'other'
  return data.id
}
const api = createClient<typeof app>('http://x')
// @ts-expect-error the id must be a number
export const wrong = () => api['GET /users/:id']({ params: { id: 'a' } })
