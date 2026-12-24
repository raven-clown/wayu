# From Express to Wayu

You know Express. This page shows one small app in Express, then the same app in Wayu. Then it compares each step.

The app has two routes: `GET /user/:id` and `POST /user`. Both need a Bearer token. The Express code uses Express 5.

## The Express app

Save this as `express.ts`.

```ts
import express, { type NextFunction, type Request, type Response } from 'express'

type User = { id: number; username: string }

const app = express()
app.use(express.json())

const users: User[] = [{ id: 1, username: 'Piyush' }]

const auth = (req: Request, res: Response, next: NextFunction) => {
  if (req.headers.authorization !== 'Bearer demo') {
    return res.status(401).json({ message: 'Invalid token' })
  }
  next()
}

app.get('/user/:id', auth, (req: Request, res: Response) => {
  const parsedId = Number(req.params.id)
  if (Number.isNaN(parsedId)) {
    return res.status(400).json({ message: 'Invalid id' })
  }

  const user = users.find((u) => u.id === parsedId)
  if (!user) {
    return res.status(404).json({ message: 'User not found' })
  }

  return res.status(200).json(user)
})

app.post('/user', auth, (req: Request, res: Response) => {
  const user: User = req.body
  if (!user || !Number.isInteger(user.id) || typeof user.username !== 'string') {
    return res.status(400).json({ message: 'Invalid user data' })
  }

  users.push(user)
  return res.status(201).json({ message: 'User inserted successfully' })
})

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status ?? 500
  if (status >= 500) console.error(err)
  return res.status(status).json({
    message: status >= 500 ? 'Internal server error' : 'Bad request',
  })
})

app.listen(8891, () => {
  console.log('Server running on 8891')
})
```

## The same app in Wayu

Save this as `wayu.ts`.

```ts
import { createApp, middleware, route, serve, t } from 'wayux'

const users = [{ id: 1, username: 'Piyush' }]

const auth = middleware({ errors: { unauthorized: 401 } }, (c) => {
  if (c.header('authorization') !== 'Bearer demo') {
    throw c.fail('unauthorized')
  }
  return { user: { id: 1 } }
})

const getUser = route.with(auth).get(
  '/user/:id',
  {
    params: { id: t.int() },
    returns: { id: t.int(), username: t.string() },
    errors: { not_found: 404 },
  },
  (c) => {
    const user = users.find((u) => u.id === c.params.id)
    if (!user) throw c.fail('not_found')
    return user
  },
)

const createUser = route.with(auth).post(
  '/user',
  {
    body: { id: t.int(), username: t.string() },
    returns: { message: t.string() },
  },
  (c) => {
    users.push(c.body)
    c.status = 201
    return { message: 'User inserted successfully' }
  },
)

export const app = createApp({ routes: [getUser, createUser] })
await serve(app, { port: 8891 })
```

## Run it

Both apps use port 8891, so run one at a time.

```sh
npm init -y
npm pkg set type=module
npm i wayux express tsx
npx tsx wayu.ts      # or: npx tsx express.ts
```

In another terminal:

```sh
curl -H "Authorization: Bearer demo" http://localhost:8891/user/1
```

You get `{"id":1,"username":"Piyush"}`.

## Step by step

### 1. Path params

Express gives you a string. You turn it into a number and check it yourself.

```ts
const parsedId = Number(req.params.id)
if (Number.isNaN(parsedId)) {
  return res.status(400).json({ message: 'Invalid id' })
}
```

In Wayu you declare the type. The handler gets `c.params.id` as a number.

```ts
params: { id: t.int() },
```

### 2. JSON body

Express needs `app.use(express.json())`. Then you check every field by hand.

```ts
const user: User = req.body
if (!user || !Number.isInteger(user.id) || typeof user.username !== 'string') {
  return res.status(400).json({ message: 'Invalid user data' })
}
```

In Wayu you list the fields in the route. Wayu reads and checks the body before your handler runs.

```ts
body: { id: t.int(), username: t.string() },
```

### 3. Auth middleware

In Express you pass the middleware to each route.

```ts
app.get('/user/:id', auth, handler)
```

In Wayu you add it with `route.with(auth)`. It runs before the handler, only on the routes where you list it. The middleware lists the errors it can throw. If it returns an object, the handler gets its fields, with types. Here that is `c.user`.

```ts
const auth = middleware({ errors: { unauthorized: 401 } }, (c) => {
  if (c.header('authorization') !== 'Bearer demo') {
    throw c.fail('unauthorized')
  }
  return { user: { id: 1 } }
})
```

### 4. Errors

In Express you write `res.status(404).json(...)` where the error happens.

```ts
if (!user) {
  return res.status(404).json({ message: 'User not found' })
}
```

In Wayu the route lists its errors with their status codes. In the handler you throw one by name.

```ts
errors: { not_found: 404 },
// ...
if (!user) throw c.fail('not_found')
```

For an error you did not plan, Express uses the `(err, req, res, next)` handler at the end. Wayu sends the client a plain 500 and does not show details.

### 5. Replies

In Express you call `res.status().json()`.

```ts
return res.status(200).json(user)
```

In Wayu you return a value. The `returns` schema checks it, and fields that are not in the schema are removed. A value that does not fit gives a plain 500, and your server logs why.

```ts
returns: { id: t.int(), username: t.string() },
// ...
return user
```

The default status is 200. To send another one, set it in the handler.

```ts
c.status = 201
```

A shorter way, a `status` option on the route, is planned for 0.2.

## The main differences

Run the same calls on both apps. These replies differ.

| Call | Express app | Wayu app |
|---|---|---|
| `GET /user/abc` | 400 | 422 |
| `POST /user` with a wrong or missing field | 400 | 422 |
| Unknown path | 404, an HTML page | 404, JSON |
| Wrong method, such as `DELETE /user/1` | 404, an HTML page | 405, JSON |

Wayu errors have their own shape. This is the reply for a missing token:

```json
{"type":"about:blank","title":"Unauthorized","status":401,"code":"unauthorized"}
```

Validation errors have an `issues` list. It says which field failed and why.

## Not in Wayu yet

- Helpers for cookies, redirects and file uploads: planned for 0.2
- Outbox for events: planned for 0.3
- WebSockets, JWT and rate limiting: planned for 0.4
- Sessions: no date yet

See the [README](../README.md) for the current plan.

## Next steps

- Read the [README](../README.md) and [docs/ARCHITECTURE.md](ARCHITECTURE.md).
- Look at [examples/shop](../examples/shop) for a bigger app with two modules.
