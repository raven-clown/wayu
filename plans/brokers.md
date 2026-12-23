# N: NATS and RabbitMQ

**Result:** the same app on five brokers. Only this line changes.

```ts
const bus = createBus(natsBroker('nats://localhost'))
const bus = createBus(rabbitBroker('amqp://localhost'))
```

The rules at the top of [m1.md](m1.md) count here too: the address is enough, it passes the same tests, and it is at most 20% behind its own client library.

**What we expect.** The rows for NATS and RabbitMQ come from reading, not from running. N-1 checks them.

| | Order by key | Counts deliveries | "Done" for one message | Drops a repeated publish |
|---|---|---|---|---|
| Redis Streams | no | yes | yes | no |
| Kafka | yes | no | no, up to an offset | no |
| NATS JetStream | no | yes | yes | yes, by id, for a short time |
| RabbitMQ (quorum queues) | no | yes | yes | no |

Delivery stays "at least once" on all of them.

## N-1 Try both clients
**Files:** `compose.dev.yaml`, `spikes/` (delete it at the end)

Start with `@nats-io/transport-node` and `@nats-io/jetstream` for NATS, and `rabbitmq-client` for RabbitMQ. All are plain JavaScript. Plan B for RabbitMQ is `amqplib`. Find out with real runs:

1. Is each row of the table above true?
2. How do we say "still working", so a slow handler does not get its message twice?
3. Does the client connect again by itself, and do our subscriptions come back?
4. Does publishing tell us that the message is stored?
5. Do they run on Bun and Deno?

Write the answers under "Notes" in `PLAN.md`, and correct the table.

## N-2 `natsBroker`
**Files:** `src/brokers/nats.ts`, `package.json`, `tsconfig.json`, `test/nats.test.ts`, `scripts/verify.mjs`, `scripts/compat.mjs`

- Entry point `wayux/nats`, with both packages as optional peers.
- Send the event id as the message id, so NATS can drop a repeated publish.
- One durable consumer per group. A new one starts at the beginning, as on Redis.
- A missing stream gives an error with the command that creates it. `createStream: true` makes it, for development.
- Publishing waits until the message is stored.

**Tests:** `contract()`. The same id published twice arrives once. A handler that is slower than the wait time runs once. NATS restarts, and events go on.

## N-3 `rabbitBroker`
**Files:** `src/brokers/rabbit.ts`, `package.json`, `tsconfig.json`, `test/rabbit.test.ts`, `scripts/verify.mjs`, `scripts/compat.mjs`

- Entry point `wayux/rabbit`, with the client as an optional peer.
- One exchange, and one quorum queue per group and event. Consumers declare their queue, because RabbitMQ drops a message that no queue wants.
- **Not the same as Redis and Kafka:** a group that starts later does not get older events. Say so in the doc comment and in the docs.
- Our own retries and dead letters stay in charge. RabbitMQ has a limit for deliveries too, so set it higher than ours.
- Publishing waits for the confirm.

**Tests:** `contract()`. An event that no group wants does not fail the publish. RabbitMQ restarts, and events go on.

## N-4 Kill, measure, explain
**Files:** `test/chaos/events.mjs`, `benchmarks/events.mjs`, `README.md`, `CHANGELOG.md`, `docs/`

Run M1-7 and M1-8 on both. Then one page: "Which broker?", with the table above, what each needs to run, and Redis as the answer for people who are not sure.

**Prove:** none of 10,000 events is lost, 5 runs in a row, on both.
