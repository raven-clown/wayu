# Versions

## What works with Wayu

Every row is tested with the package as users install it: `npm run compat`.

| | Oldest | Newest | Last one that failed |
|---|---|---|---|
| Node | 20.3 | 26.15 | 18 |
| Bun | 1.1 | 1.5 | 1.0 |
| Deno | 2.0 | 2.9 | not tried |
| Cloudflare Workers (`workerd`) | newest only | 1.20261217 | not tried |
| TypeScript | 5.0 | 7.1 | not tried, 4.x has no `const` type parameters |
| Zod | 3.24 | 4.6 | not tried, older ones do not speak Standard Schema |
| Valibot | 1.0 | 1.6 | not tried |
| ArkType | 2.0 | 3.0 | not tried |
| ioredis | 5 | 6.2 | not tried |
| Redis | 6.2 | 8 | older ones cannot find stuck events |

Last run: 20 December 2026. The Redis range comes from the commands we use. That run used Redis 7.0, and CI covers the others.

Some parts need newer versions, because their clients do: `wayux/kafka` will need Node 22.22, and `wayux/nats` Node 22. They check the version when they start and say what to upgrade. Contributors need Node 22.18, and 22.22 once `wayux/kafka` is in the repository.

### How long we keep an old version

- As long as it passes, and at least **12 months** after its makers stopped supporting it.
- Dropping one is a breaking change. The changelog says so one release ahead.

| Version | Support by its makers ends | We may drop it from |
|---|---|---|
| Node 20 | 30 April 2026 | May 2027 |
| Node 22 | 30 April 2027 | May 2028 |
| Node 24 | 30 April 2028 | May 2029 |
| Node 26 | 30 April 2029 | May 2030 |

## How we number releases

| Number | Example | May contain |
|---|---|---|
| Patch | 0.2.**1** | Fixes. Before 1.0 also a new optional field that changes nothing for people who do not use it. Never a change that can break a user |
| Minor before 1.0 | 0.**3**.0 | Features, and breaking changes with upgrade notes |
| Minor after 1.0 | 1.**3**.0 | Features only |
| Major | **2**.0.0 | Breaking changes that 1.x warned about |
| Beta | 0.2.0-**beta.1** | Anything. Install with `npm i wayux@next` |
| Candidate | 1.0.0-**rc.1** | Fixes only |

npm tags: `latest` is for everyone, `next` is for betas and candidates. Only the newest minor gets fixes before 1.0. After 1.0 the last minor of the previous major gets security fixes for 12 months.

## Releases

Each release does one thing that a user can notice.

### 0.1: first release (December 2026)

| Version | Contents | Ready when |
|---|---|---|
| 0.1.0 | Everything in the README today | A new folder with `npm i wayux` runs the first example |
| 0.1.1 | The same code, published by CI with provenance | npm shows the provenance badge |
| 0.1.x | Fixes | |

### 0.2: fast, easy, and Kafka (January and February 2027)

| Version | Contents | Ready when |
|---|---|---|
| 0.2.0-beta.1 | Faster replies on every runtime, less work per request on Node and Bun, a speed check in CI | Against Fastify, Elysia and Hono, no rival is more than 5% ahead in any column of the README benchmark, on Node and Bun. If one still is, it ships anyway and the README shows it |
| 0.2.0-beta.2 | `status` and `redirect`, typed cookies, file uploads with `t.file`, `group` with middleware, `bearer` | Each one has a test for the types users see, and a sample in the README |
| 0.2.0-beta.3 | New `Broker` interface with `id`, `key`, `tx` and `start`. Redis and memory use it | The broker contract passes |
| 0.2.0-beta.4 | `wayux/kafka`: publish, consume, order by key | The contract passes on Kafka |
| 0.2.0-beta.5 | Rebalance and shutdown | None of 10,000 events is lost when consumers are killed, 5 runs in a row. Duplicates are allowed |
| 0.2.0 | Speed of events, docs | Redis and Kafka are at most 20% behind their own client libraries, or the docs show the number and the reason |

**Breaks:** people who wrote their own broker. `publish` gets a third argument. A middleware that returns `cookies` or `cookie` no longer compiles, and fails each request with a 500, because the context now uses those names.

0.2 does three things: speed, ease of use and Kafka. Speed and ease of use come first, so they can be tried with `npm i wayux@next` before Kafka is done.

### 0.3: no lost events (March 2027)

| Version | Contents | Ready when |
|---|---|---|
| 0.3.0-beta.1 | `wayux/postgres`: `transaction` and `outbox` | A rollback sends nothing, and an outage loses nothing |
| 0.3.0-beta.2 | `once`, cleanup, outbox metrics | 20 calls at the same time do the work once |
| 0.3.0 | The shop example on PostgreSQL, docs | 100 random `kill -9` and each order is charged once, even when its event arrives twice |

### 0.4: the usual parts (March and April 2027)

| Version | Contents | Ready when |
|---|---|---|
| 0.4.0-beta.1 | Correct `c.ip` everywhere, WebSockets on the server | Works on Node, Bun and Deno |
| 0.4.0-beta.2 | WebSockets in the client | Wrong message types do not compile |
| 0.4.0-beta.3 | `wayux/jwt`, rate limits, a limit for running requests | The list of forged tokens is refused |
| 0.4.0-beta.4 | `wayux/nats` and `wayux/rabbit` | The broker contract passes on both, and none of 10,000 events is lost when consumers are killed. At most 20% behind their own client libraries, or the docs show the number and the reason |
| 0.4.0 | Docs | |

**Breaks:** `c.ip` is the socket address unless `trustProxy` is set.

### 0.5: ready for everyone (April and May 2027)

| Version | Contents | Ready when |
|---|---|---|
| 0.5.0-beta.1 | Website, checked code samples, Kubernetes tests in CI | A rolling update on a real cluster loses no request |
| 0.5.0 | Launch | 4 of 5 new people finish the first page alone in 10 minutes |
| 0.5.x | Answers to what people run into | |

### 1.0: a promise (no date)

| Version | Contents | Ready when |
|---|---|---|
| 0.6 to 0.9 | What users ask for most. Every breaking change we still want | |
| 1.0.0-rc.1 | No new features from here | The last 0.x release went 8 weeks without a breaking change |
| 1.0.0 | The same code as the last candidate | 3 projects of other people ran it for a month |
