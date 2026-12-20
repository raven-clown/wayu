# Contributing

Thank you for helping. You need Node 22.18 or newer, Bun and Docker.

```sh
npm install
docker compose -f compose.dev.yaml up -d --wait
REDIS_URL=redis://127.0.0.1:6379 npm run verify
```

On Windows, use WSL for the tests that kill processes.

## Your first change

1. Pick an issue with the label `good first issue` and say that you take it.
2. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), about 5 minutes.
3. Write a test that fails. Make it pass.
4. Run `npm run format`, then `npm run verify`.
5. If a user can notice the change, add one line to `## Unreleased` in [CHANGELOG.md](CHANGELOG.md), under `Added`, `Changed`, `Fixed` or `Security`. The release notes are made from these lines, with your name and pull request.
6. Open a pull request. Give it a title like `fix: keep cors headers on errors`. The title becomes the commit message. Say what changes for a user. You get a first answer within 2 days.

Questions are welcome in any English. Nobody minds mistakes.

## Good things to build

Each of these lives in its own file and needs no change to the core:

- **Brokers:** NATS JetStream, RabbitMQ. Implement `Broker` from `src/events/broker.ts` and pass `contract()` from `test/support/contract.ts`.
- **Extras:** sessions, compression, ETags.
- **Examples:** Cloudflare Workers, a React front end, a database library.

## What we say no to

- A package in `dependencies`
- `eval` or `new Function`
- Types of one route that depend on another route
- A feature before 1.0 that is on the "Not before 1.0" list in [PLAN.md](PLAN.md)

The full rules are in [AGENTS.md](AGENTS.md). You are responsible for every line you send.

By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).
