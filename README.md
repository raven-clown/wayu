# Wayu

[![CI](https://github.com/raven-clown/wayux/actions/workflows/ci.yml/badge.svg)](https://github.com/raven-clown/wayux/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/wayux)](https://www.npmjs.com/package/wayux)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/raven-clown/wayux/badge)](https://scorecard.dev/viewer/?uri=github.com/raven-clown/wayux)
[![CodeQL](https://github.com/raven-clown/wayux/actions/workflows/codeql.yml/badge.svg)](https://github.com/raven-clown/wayux/actions/workflows/codeql.yml)

A TypeScript backend framework where every route stands on its own. Write one codebase, then run it as a monolith, a modular monolith or microservices.

```sh
npm i wayux
```

```ts
import { createApp, middleware, route, serve, t } from 'wayux'

const auth = middleware({ errors: { unauthorized: 401 } }, (c) => {
  if (c.header('authorization') !== 'Bearer demo') throw c.fail('unauthorized')
  return { user: { id: 1 } } // typed as c.user from here on
})

const getUser = route.with(auth).get(
  '/users/:id',
  {
    params: { id: t.int() },
    returns: { id: t.int(), name: t.string() }, // other fields are removed
    errors: { not_found: 404 },
  },
  (c) => {
    if (c.params.id > 100) throw c.fail('not_found')
    return { id: c.params.id, name: 'Mali' }
  },
)

export const app = createApp({ routes: [getUser] })
await serve(app, { port: 3000 })
```

```ts
import { createClient } from 'wayux/client'
import type { app } from './server.ts'

const headers = { authorization: 'Bearer demo' }
const api = createClient<typeof app>('http://localhost:3000', { headers })
const { data, error } = await api['GET /users/:id']({ params: { id: 7 } })

if (error) console.log(error.code) // 'not_found' | 'unauthorized' | 'invalid_request' | ...
else console.log(data.name) // string
```

> **Status: 0.1, experimental.** Nobody has run it in production yet.

| Runs on | Works with |
|---|---|
| Node 20.3 to 26, Bun 1.1 to 1.5, Deno 2, Cloudflare Workers | TypeScript 5.0 to 7.1, Zod 3.24 and 4, Valibot 1, ArkType 2 and 3 |

All of these are tested. See [docs/VERSIONS.md](docs/VERSIONS.md).

## What is different

- **No hidden scopes.** Middleware runs top to bottom and applies where you list it. There is no plugin encapsulation to learn.
- **Errors are typed** from the route to the client, and appear in the OpenAPI document.
- **Types stay fast.** Routes do not build on each other, so the cost grows in a straight line.
- **Safe by default.** Undeclared fields never leave the server, bodies are limited to 1 MB, and unexpected errors show the client only a plain 500.
- **No dependencies and no `eval`.** The same code runs on Cloudflare Workers.
- **Bring your own schemas.** Zod, Valibot and ArkType work anywhere `t` does.

## One codebase, four layouts

| Layout | What you do |
|---|---|
| Monolith | `createApp({ routes })` |
| Modular monolith | Split into `defineModule(name, { routes, consumers, start, stop, ready })` |
| Microservices | Deploy the same image several times with a different `MODULES` |
| Event-driven | `event()`, `on()` and `bus.publish()`, in memory or on Redis Streams |

```ts
// Runs everything, or only the modules named in MODULES.
const app = createApp({ modules: select([orders, billing], process.env.MODULES), bus })

// Calls billing inside the process, or over HTTP once BILLING_URL is set. The calling code never changes.
const billing = connect(billingModule, process.env.BILLING_URL, { timeout: 2_000, retries: 2 })
```

```ts
const OrderPaid = event('order.paid', { id: t.string() })
const bus = createBus(redisBroker(new Redis(url)))      // or memoryBroker()

on(OrderPaid, { retries: 5 }, async (order, info) => console.log(order.id, info.attempt))
await bus.publish(OrderPaid, { id: '42' })
```

Every module gets its own copy of an event, and replicas of a module share the work. Failed events are retried, then kept in `events:<event>.dead.<consumer>`.

An event travels as JSON and is checked again when it arrives, so its schema has to accept its own result. `z.coerce.date()` works, and `publish` refuses data that the consumer could not read. A transform runs on both sides, so it must leave its own result as it is.

Delivery is **at least once**, so a handler can run twice. Use `info.id` to skip work already done. Saving to a database and publishing are two steps: if you cannot lose an event between them, use an outbox table. Wayu does not include one yet.

The full example is in [`examples/shop`](examples/shop).

## Kubernetes

`serve(app, { port: 3000, admin: 9090 })` opens a second, private port:

| Path | Use |
|---|---|
| `/livez` | Liveness. Never checks other systems, so a slow database cannot restart your pods |
| `/readyz` | Readiness. Runs each module's `ready` and checks the broker |
| `/metrics` | Prometheus: request times by route pattern, events handled, memory |

On SIGTERM the app turns not ready, keeps serving for 5 seconds while load balancers catch up, finishes running requests and events, then exits with 0. A stream that is still open after `grace` (20 seconds) is cut. Trace context (W3C `traceparent`) follows calls made with `from: c` and events. Manifests are in [`examples/shop/k8s`](examples/shop/k8s).

## Benchmarks

Thousands of requests per second, higher is better. Median of 3 runs on a 2-core cloud machine: one core for the server, one for `wrk` with 64 connections. "GET" validates a path param and a query value. "POST" validates a JSON body. The reply is checked against a schema too, except in NestJS, which does not do that by itself.

| Node 22 | Text | GET | POST |
|---|--:|--:|--:|
| **Wayu 0.1** | 95 | 78 | 69 |
| Fastify 5.12 | 93 | **92** | **77** |
| Hono 5.0 + Zod | 91 | 47 | 36 |
| Elysia 1.4 | 89 | 50 | 20 |
| Elysia 2.0-rc.10 | 89 | 34 | 27 |
| Koa 3.3 + Zod | 54 | 38 | 25 |
| NestJS 12.7 (Fastify) | 48 | 22 | 17 |
| Express 5.3 + Zod | 13 | 13 | 11 |

| Bun 1.4 | Text | GET | POST |
|---|--:|--:|--:|
| **Wayu 0.1** | 142 | **114** | **90** |
| Elysia 2.0-rc.10 | 161 | 102 | 84 |
| Elysia 1.4 | **185** | 96 | 64 |
| Hono 5.0 + Zod | 153 | 84 | 79 |

Runs differ by 10% or more, so read close numbers as a tie. Elysia 2 was tested without its optional build plugin. In a real service the database usually matters far more than any of this.

| Typed server and client | Type check, 300 routes | 1,000 routes | Memory, 1,000 routes | Bundle, gzip |
|---|--:|--:|--:|--:|
| **Wayu 0.1** | **1.5 s** | **5.3 s** | **277 MB** | **11 KB** |
| Elysia 1.4 | 2.2 s | 6.4 s | 688 MB | 89 KB |
| Elysia 2.0-rc.10 | 2.8 s | 9.1 s | 672 MB | 115 KB |
| Hono 5.0 + Zod | 4.7 s | 19.6 s | 1,459 MB | 35 KB |

Measured with TypeScript 5.9 on 20 December 2026. The code was reorganized after that. The time Wayu itself needs per request stayed within 0.2 microseconds, so the tables were not run again. The programs are in [`benchmarks`](benchmarks).

## When to choose something else

- **Fastify** for the fastest Node server and a large set of proven plugins.
- **NestJS** for dependency injection, or Kafka, NATS, RabbitMQ and gRPC today.
- **Encore** if you want your cloud infrastructure created from code.
- **Hono or Elysia** if you need WebSockets, which Wayu does not have yet.

Also missing: helpers for cookies, redirects and file uploads, rate limiting, sessions, an outbox, and brokers for Kafka, NATS and RabbitMQ. [Help is welcome](CONTRIBUTING.md).

## What comes next

| Version | Contents |
|---|---|
| 0.2 | Faster on Node and Bun, helpers for status codes, redirects, cookies and file uploads, then Kafka |
| 0.3 | An outbox on PostgreSQL, so no event is lost |
| 0.4 | WebSockets, JWT, rate limits, then NATS and RabbitMQ |
| 0.5 | Website and Kubernetes tests in CI |

The tasks are in [PLAN.md](PLAN.md), and the release rules in [docs/VERSIONS.md](docs/VERSIONS.md).

## More

| Read | For |
|---|---|
| [examples/shop](examples/shop) | Two modules, run together or as two services |
| [From Express to Wayu](docs/from-express.md) | Move from Express to Wayu with one example |
| [benchmarks](benchmarks) | How the numbers above were made, and how to run them |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How a request and an event move through the code |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Your first pull request |
| [SUPPORT.md](SUPPORT.md) | Where to ask a question |
| [SECURITY.md](SECURITY.md) | How to report a security problem |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | How we treat each other |

## License

MIT
