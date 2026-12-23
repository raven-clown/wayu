# Tech stack

Two rules look like opposites, and both hold:

- **Tools we build with** are always the newest release. Dependabot opens an update every week.
- **Versions users may have** go back as far as our tests pass. See [VERSIONS.md](VERSIONS.md).

Versions below were checked on 20 December 2026.

## Languages

| Language | Where | Why |
|---|---|---|
| TypeScript 7.1 | `src/`, `test/`, `examples/` | Types are the product. Node runs the files directly, so there is no build while developing |
| JavaScript (`.mjs`) | `scripts/`, `test/compat/`, `benchmarks/` | Runs anywhere, also before anything is installed |
| SQL | `sql/` (from 0.3) | Tables for the outbox. Users run it themselves |
| Lua | inside `brokers/` and `extras/` (from 0.4) | Only for Redis steps that must happen as one |
| YAML | CI, Compose, Kubernetes | |
| English | everything people read | One language for all contributors |

Not used: decorators, `enum`, `namespace`, JSX, shell scripts for anything a contributor needs on Windows.

## What users install

Nothing but Wayu. `dependencies` is empty and stays empty.

| Optional package | For | Newest | Why this one |
|---|---|---|---|
| `ioredis` | `wayux/redis` | 6.2 | Any client with `call`, `duplicate` and `disconnect` works |
| `@platformatic/kafka` | `wayux/kafka` (0.2) | 2.23 | Plain JavaScript, so no compiler in Alpine images. `kafkajs` has no new releases |
| `pg` | `wayux/postgres` (0.3) | 8.23 | The common choice. We only need `query` and `connect` |
| `crossws` | `wayux/ws` (0.4) | 0.4 | One API for all runtimes |
| `@nats-io/transport-node`, `@nats-io/jetstream` | `wayux/nats` (0.4) | 3.5 | The official client, in plain JavaScript |
| `rabbitmq-client` | `wayux/rabbit` (0.4) | 5.2 | No dependencies of its own. Plan B is `amqplib` |
| `zod`, `valibot`, `arktype` | instead of `t` | 4.6, 1.6, 3.0 | They all speak Standard Schema |

## What contributors use

| Tool | Version | Job | Why not something else |
|---|---|---|---|
| Node | 26 LTS, at least 22.18 | Runs source and tests | From 22.18 it runs TypeScript without a flag |
| Bun | 1.5 | Second runtime for the tests | Many users come from Elysia |
| `node:test` | built in | Test runner | Vitest would add packages for features we do not use |
| `tsc` | 7.1 | Type check and build | A bundler would hide the output from users who debug |
| Biome | 2.6 | Format and lint | One fast tool in place of ESLint and Prettier |
| `fast-check` | 5.0 | Random input for `test/fuzz.test.ts` | Works with `node:test` and Bun, and shrinks a failure to the smallest case |
| Docker Compose | any | Redis, Kafka, PostgreSQL, NATS and RabbitMQ for tests | |
| `wrk` | 4 | Load for the benchmarks, and for the speed table of each pull request | One core is enough to fill one server |
| VitePress | 1.6 | Website in `site/` (0.5) | Has its own `package.json`, so nothing leaks into ours |
| `kind` | 0.33 | Real Kubernetes in CI (0.5) | Small and quick to start |

## Services in tests

| Service | Image | Also tested in CI |
|---|---|---|
| Redis | `redis:8` | `redis:6.2`, `redis:7`, `valkey:9` |
| Kafka (0.2) | `apache/kafka`, newest that the client supports | the oldest that the client supports |
| PostgreSQL (0.3) | `postgres:19` | 15 and 17 |
| NATS, RabbitMQ (0.4) | newest of `nats` and `rabbitmq` | the oldest that passes, found in N-1 |

## GitHub

| Part | Choice |
|---|---|
| CI | GitHub Actions: `verify` on each push, `speed` on pull requests that change the code, `compat` each week and before a release |
| Updates | Dependabot, one grouped pull request a week |
| Publishing | npm trusted publishing, without a stored token, with provenance |
| Security | Private vulnerability reports |

## Adding a tool or package

Answer these in the pull request:

1. What can we not do without it?
2. Who looks after it, and when was the last release?
3. How many packages does it bring along?
4. How do we take it out again?

An optional package for users also needs its own entry point, a test against its oldest and newest version in `scripts/compat.mjs`, and a row in this file.
