# N: NATS and RabbitMQ

**Result:** the same app on five brokers. Only this line changes.

```ts
const bus = createBus(natsBroker('nats://localhost'))   // or rabbitBroker('amqp://localhost')
```

The rules at the top of [m1.md](m1.md) apply here too: you only give the address, it passes the same tests, and it is at most 20% behind its own client library.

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
4. Does publishing tell us that the message is stored, and in RabbitMQ also that no queue took it?
5. Can we give a message back so that it returns after a wait, not at once?
6. Can we turn off the delivery limit of RabbitMQ and still read the count?
7. Do they run on Bun and Deno?

Write the answers under "Notes" in `PLAN.md`, and correct the table.

## N-2 `natsBroker`
**Files:** `src/brokers/nats.ts`, `package.json`, `tsconfig.json`, `test/nats.test.ts`, `scripts/verify.mjs`, `scripts/compat.mjs`, `.github/workflows/`

- Entry point `wayux/nats`, with both packages as optional peers. They need Node 22.
- One stream for all events and dead letters.
- The message id is the topic and the event id together, so NATS can drop a repeated publish. NATS looks for repeats in the whole stream. With the event id alone it would drop a dead letter as a repeat of its event, and the publish would still succeed.
- One durable consumer per group **and event**. NATS does not allow dots in its name, and our groups can have them, so escape the name. Two different groups must never get the same name.
- A new consumer starts at the beginning, as on Redis.
- A missing stream gives an error with the command that creates it. `createStream: true` makes it, for development.
- Publishing waits until the message is stored.

**Tests:** `contract()`. The same event published twice with one id arrives once. An event that fails every try is in the dead letters, also when two groups bury it. A handler that is slower than the wait time runs once. NATS restarts, and events go on.

## N-3 `rabbitBroker`
**Files:** `src/brokers/rabbit.ts`, `package.json`, `tsconfig.json`, `test/rabbit.test.ts`, `scripts/verify.mjs`, `scripts/compat.mjs`, `.github/workflows/`

- Entry point `wayux/rabbit`, with the client as an optional peer.
- One exchange, and one quorum queue per group and event. Consumers declare their queue, because RabbitMQ drops a message that no queue wants.
- Nobody subscribes to dead letters, so `start` declares a queue for each dead letter topic. Without it, every dead letter would disappear.
- An event that no queue wants is fine. A dead letter that no queue wants must fail its publish.
- **Not the same as Redis and Kafka:** a group that starts later does not get older events. Say so in the doc comment and in the docs.
- Our own retries and dead letters stay in charge, so turn off the delivery limit with `x-delivery-limit: -1`. RabbitMQ 4 stops at 20 by default and then drops the message. We cannot work out a limit from `retries`, because `subscribe` does not get it.
- Publishing waits for the confirm.

**Tests:** `contract()`. An event that no group wants does not fail the publish. A dead letter is still in its queue after RabbitMQ restarts. A message that comes back 30 times is not lost. RabbitMQ restarts, and events go on.

## N-4 Kill, measure, explain
**Files:** `test/chaos/events.mjs`, `benchmarks/events.mjs`, `README.md`, `CHANGELOG.md`, `docs/`

Run M1-7 and M1-8 on both. Then one page: "Which broker?", with the table above, what each needs to run, and Redis as the answer for people who are not sure.

**Prove:** none of 10,000 events is lost, 5 runs in a row, on both.
