# Architecture

## The idea in one picture

```text
request -> runtime -> app -> router -> middleware -> params, query, body -> handler -> reply -> after hooks
event   -> broker  -> check data -> handler -> done, try again, or dead letters
```

Work that can happen at startup happens at startup. `createApp` compiles each route into one function, so a request only runs what its own route needs.

## Folders

```text
src/
  index.ts        the public API, exports only
  base/           small helpers with no knowledge of Wayu
  schema/         t, validation, Standard Schema, JSON Schema
  http/           context, router, middleware, routes, input, replies, streams, cors
  events/         event types, the bus, retries, the in-memory broker
  app/            createApp, modules, start and stop order, OpenAPI
  client/         the typed client, also used in browsers
  runtime/        serve, probes, metrics, the Node adapter
  brokers/        adapters for message systems, one entry point each
  extras/         optional middleware with its own entry point, such as wayux/jwt (from 0.4)
test/
  *.test.ts       one file per topic, through the public API
  types.test.ts   what must compile and what must not
  support/        shared helpers and the broker contract
  compat/         small programs that use the published package
scripts/          checks that run in verify and CI
docs/             for contributors
site/             the website for users (from 0.5)
plans/            the details of each milestone
examples/         complete apps
benchmarks/       programs behind the numbers in the README
```

## Layers

A folder may import from itself and from the folders to its left.

```text
base <- schema <- http <- events <- app <- client <- runtime
```

`brokers` may use `base` and `events`. `extras` may use `base`, `schema` and `http`. There are no import cycles, not even between types. `scripts/structure.mjs` checks all of this.

## Where does new code go?

1. Does it talk to another system? `brokers/` or `extras/`, with its own entry point.
2. Does it need `node:*`? `runtime/node.ts`, or an entry point that says so.
3. Would it make sense without HTTP? `base/`, `schema/` or `events/`.
4. Otherwise it belongs in `http/` or `app/`.

## Entry points

| Import | Runs on | Needs |
|---|---|---|
| `wayux` | Node, Bun, Deno, Workers | nothing |
| `wayux/client` | the same, and browsers | nothing |
| `wayux/node` | Node | nothing |
| `wayux/redis` | Node, Bun, Deno | `ioredis` |
| `wayux/kafka` (0.2) | Node | `@platformatic/kafka` |
| `wayux/postgres` (0.3) | Node, Bun, Deno | `pg` |
| `wayux/nats`, `wayux/rabbit` (0.4) | Node, others after N-1 | `@nats-io/transport-node` and `@nats-io/jetstream`, `rabbitmq-client` |
| `wayux/ws`, `wayux/jwt` (0.4) | see [VERSIONS.md](VERSIONS.md) | `crossws`, nothing |

## Words

Use these names in code, docs and messages.

| Word | Meaning |
|---|---|
| Route | A method, a path, its options and a handler. Never knows about other routes |
| Middleware | Runs before the handler. Adds values, stops the request or adds an `after` hook |
| Module | One part of a system: routes, consumers, start, stop and ready |
| Event | A named fact with checked data |
| Consumer | Handles one event type for one module |
| Group | All copies of one consumer. They share the work |
| Broker | Stores and delivers messages |
| Dead letter | An event that failed every try |
| Source, Reply | What a runtime gives the app, and what it gets back |
| Fail | An error that is safe to show to the client |
| Drain | Time after SIGTERM when the app still serves but asks clients to leave |

## Promises that tests protect

- An event is done only after its handler finished. It may run twice, so handlers use `info.id`.
- Headers from middleware, such as CORS, are also on error replies.
- `start` runs modules in order, `stop` runs them in reverse, and consumers stop first.
- The type cost of 1,000 routes grows in a straight line.
