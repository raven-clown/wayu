# Plan

**Goal:** the first choice for people who want to start with a monolith and split it later without rewriting.

**In one line:** *Start as a monolith. Split without rewriting.*

Take the first open task, finish it in one commit, tick it, and repeat. Skip a task whose issue has an assignee: someone else is building it.

## Decided

| Topic | Decision | Reason |
|---|---|---|
| What we promise | One codebase, four layouts, and the fastest | Speed is the first thing people compare. Today Fastify wins GET and POST on Node, and Elysia wins Text on Bun, so the S tasks come first |
| Speed rivals | Fastify, Elysia and Hono, on Node and Bun | The fastest well-known servers. We do the same checks as they do |
| Easy before fast | Speed never makes the code users write longer or harder. Defaults are fast | People choose what they can learn in 10 minutes. Speed work stays inside Wayu |
| Main rivals | Encore and NestJS | Encore can split services too, but with its own tools. Wayu is only an npm package |
| Packages | One package with separate entry points, such as `wayux/kafka` | One person can look after it |
| Kafka client | `@platformatic/kafka`, with `@confluentinc/kafka-javascript` as plan B | Plain JavaScript, no compiler in Alpine images, still maintained |
| Brokers | Kafka in 0.2, NATS JetStream and RabbitMQ in 0.4. All pass the same tests | Changing the broker is one line, so each one has to behave the same or say where it does not |
| Order of events | The key belongs to the event: `event(name, data, { key: 'id' })` | A key given on each publish is easy to forget, and then the order breaks in silence |
| WebSockets | `crossws` as an optional peer | One API for all runtimes |
| Outbox | PostgreSQL only at first | One that works well is better than three |
| `Broker` change | Once, in M1-2, for both M1 and M2 | People with their own broker change it once |
| Languages | English in the repository | More people can help |
| Versions | Newest tools, oldest users. See [docs/VERSIONS.md](docs/VERSIONS.md) | |

**Not before 1.0:** ORM, dependency injection, decorators, GraphQL, gRPC, server-side rendering, code generators, cloud services.

## Tasks

### M0: ready to open, v0.1, 21 to 27 December 2026 ([details](plans/m0.md))
- [x] M0-1 Package details and community files
- [x] M0-2 Workers and Deno in CI
- [x] M0-3 Publishing workflow

### S: the fastest, v0.2, 28 December to 10 January ([details](plans/speed.md))
- [x] S-1 Measure where the time goes
- [x] S-2 A speed check in CI
- [x] S-3 Clean and write a reply in one pass: tried, not faster, so nothing changed
- [ ] S-4 Node: fewer objects per request
- [ ] S-5 Web runtimes: less work per request
- [ ] S-6 Bun finds fixed paths itself
- [ ] S-7 Run the benchmark again

### D: easy to use, v0.2, 11 to 24 January ([details](plans/dx.md))
- [ ] D-1 `status` for the success reply
- [ ] D-2 `redirect`
- [ ] D-3 Cookies
- [ ] D-4 File uploads
- [ ] D-5 `group` with middleware
- [ ] D-6 Small things

### M1: Kafka, v0.2, 25 January to 14 February ([details](plans/m1.md))
- [ ] M1-1 Try the Kafka client
- [ ] M1-2 New `Broker` interface
- [ ] M1-3 Track finished offsets
- [ ] M1-4 Queues by key
- [ ] M1-5 `kafkaBroker`
- [ ] M1-6 Rebalance and shutdown
- [ ] M1-7 Kill the consumers
- [ ] M1-8 Speed of events
- [ ] M1-9 Docs

### M2: no lost events, v0.3, 15 February to 7 March ([details](plans/m2.md))
- [ ] M2-1 `transaction` and tables
- [ ] M2-2 `outbox`
- [ ] M2-3 `once`
- [ ] M2-4 Cleanup and metrics
- [ ] M2-5 The shop example on PostgreSQL
- [ ] M2-6 100 times `kill -9`

### M3: the usual parts, v0.4, 8 to 28 March ([details](plans/m3.md))
- [ ] M3-1 Correct `c.ip`
- [ ] M3-2 WebSockets on the server
- [ ] M3-3 WebSockets in the client
- [ ] M3-5 `jwt`
- [ ] M3-6 `rateLimit`
- [ ] M3-7 Limit running requests

### N: NATS and RabbitMQ, v0.4, 29 March to 11 April ([details](plans/brokers.md))
- [ ] N-1 Try both clients
- [ ] N-2 `natsBroker`
- [ ] N-3 `rabbitBroker`
- [ ] N-4 Kill, measure, explain

### M4: ready for everyone, v0.5, 12 April to 2 May ([details](plans/m4.md))
- [ ] M4-1 Check the code in the docs
- [ ] M4-2 Website
- [ ] M4-3 Real Kubernetes in CI
- [ ] M4-4 New benchmarks, with Encore
- [ ] M4-5 Ten good first issues

Versions and betas are in [docs/VERSIONS.md](docs/VERSIONS.md).

## Notes

Date, task, what a later task needs to know.
