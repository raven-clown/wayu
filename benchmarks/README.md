# Benchmarks

The programs behind the numbers in the [README](../README.md). Each framework does the same work: validate the input, check the reply against a schema, and remove undeclared fields.

## Time per request, no network

```sh
npm run build
node benchmarks/overhead.mjs
bun benchmarks/overhead.mjs
```

It prints microseconds per request for three paths:

| Column | What it times |
|---|---|
| core | `app.handle`: routing, validation, the handler and the reply |
| web | `app.fetch`, as Bun, Deno and Workers call it, without building the `Request`. It includes reading the reply body in JavaScript, which a real server does natively |
| node | the Node handler with stand-in `req` and `res`, as `node:http` calls it |

Lower is better. Use it before and after a change. It runs on any machine.

## The speed check in CI

A pull request that changes `src/` is timed against `main`, on Node and Bun. To do the same on your machine, build both and give the two `dist` folders:

```sh
node benchmarks/compare.mjs ../main/dist dist        # add bun to run it on Bun
```

It runs `overhead.mjs` 5 times for each build, in turns. A path is slower when both its fastest and its middle run take more than 5% and more than 0.05 microseconds longer. A slower path is measured again, and the check fails only when it is slower both times. It also fails when a build gives a wrong reply, because errors are quick to make and would look fast.

Why so careful: we timed the same code against itself, 40 pairs of runs on Bun and 16 on Node, on Windows. With only the fastest run and the 5% rule, more than half of the checks would fail. With these rules it is less than 1 in 100 when we draw many checks at random from those runs, and a GET that gets 0.25 microseconds slower was still found every time. The exception is `web` on Node. Node's own `Request` takes most of that time, so only a loss of about 1 microsecond shows.

The job summary also shows requests per second for both. Those numbers never fail the check, because the machines are shared.

Both builds run the `overhead.mjs` of the branch. A new case there can only use what `main` already has, so add the case in a second pull request when it needs a new API.

The check does not block a merge. If a fix has to cost some speed, say why in the pull request.

## Requests per second

Needs Linux or WSL with `wrk`, `taskset` and at least 2 CPU cores.

```sh
npm run build
bash benchmarks/setup.sh             # one folder per framework in benchmarks/.work
cd benchmarks/.work
bash run.sh node wayu fastify hono elysia1 elysia2
bash run.sh bun wayu elysia1 elysia2 hono
```

The server gets core 0 and `wrk` gets core 1, with 64 connections. Each framework runs 3 times. Use the middle number. Runs can differ by 10%, so read close numbers as a tie.

## Where the time goes

```sh
cd benchmarks/.work
bash ../profile.sh node wayu         # writes profiles/node-wayu.cpuprofile
bash ../profile.sh bun elysia1
```

Open the file in Chrome DevTools (Performance, load profile) or at speedscope.app.

## Type checking

```sh
cd benchmarks/.work
node gen.mjs 300
(cd wayu && npx tsc --extendedDiagnostics)
```

| File | Use |
|---|---|
| `wayu.mjs`, `fastify.mjs`, `hono.mjs`, `elysia1.mjs`, `elysia2.mjs`, `express.mjs`, `koa.mjs`, `nest.ts` | The same three routes in each framework |
| `post.lua` | The POST body for `wrk` |
| `overhead.mjs`, `compare.mjs` | Time per request, for one build or for two |
| `run.sh`, `table.mjs` | Requests per second, and a table of them: `bash run.sh node wayu fastify \| node ../table.mjs` |
| `gen.mjs` | Makes typed apps with many routes, for type check time |
