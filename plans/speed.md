# S: the fastest

**Result:** in every column of the README benchmark (Text, GET, POST), on Node and on Bun, no rival is more than 5% ahead of Wayu, and Wayu is first in most of them.

**Rivals:** Fastify, Elysia and Hono, newest versions, set up as their docs advise for production. The newest Node LTS and the newest Bun. Runs that differ by less than 5% are a tie, and the README says so.

**If we still lose:** 0.2.0-beta.1 ships anyway, with the losing column in the README and the reason. The D tasks start on time. The gap becomes an issue with the label `help wanted`.

## Where we started

The README numbers, on a 2-core cloud machine. The gaps are in microseconds (us) per request:

| README, 20 December 2026 | Text | GET | POST |
|---|--:|--:|--:|
| Node: Wayu / best other | 95 / 93 Fastify (tie) | 78 / 92 Fastify: 1.9 us behind | 69 / 77 Fastify: 1.5 us behind |
| Bun: Wayu / best other | 142 / 185 Elysia 1.4: 1.6 us behind | 114 / 102 Elysia 2 | 90 / 84 Elysia 2 (tie) |

A newer run and the causes are under "Findings" at the end.

## Rules for every task here

- Users get the speed without doing anything. No new option, no new way to write a route, no change to the code in the README. If a gain needs one of these, leave it out.
- Same work as the others: validate the input, check the reply, strip undeclared fields. No shortcut that only helps the benchmark.
- No `eval` and no `new Function`, so no generated code. Closures built at startup are fine.
- Load numbers need Linux or WSL with `wrk`, `taskset` and 2 cores, as `benchmarks/run.sh` does. A task done on Windows shows `overhead.mjs` before and after in its commit message and takes load numbers from the S-2 check.
- A gain under 3% is noise. Leave it out unless it also makes the code simpler.
- Deno and Workers are not speed targets, but they must not get slower. A task that touches `src/http/web.ts` or `src/runtime/listen.ts` also runs `npm run compat -- deno=latest workerd=latest`.

## S-1 Measure where the time goes
**Files:** `benchmarks/overhead.mjs`, `benchmarks/profile.sh`, "Findings" at the end of this file

- `overhead.mjs` also times `app.fetch(new Request(...))` and the Node handler with stub `req` and `res`, so that all three paths have a number.
- On Linux or WSL, take CPU profiles (`node --cpu-prof`, and Bun's profiler) for Wayu and the best rival in all six cells. Compare the top 15 functions.
- Find out if Elysia 1.4 serves `GET /` as a Response built once at startup. If it runs no handler per request, Text on Bun counts as met when Wayu leads every rival that runs its handler, and the README says why.

Write the gap of each cell in microseconds, and the 3 largest causes, under "Findings". Change S-3 to S-6 if the findings say so.

## S-2 A speed check in CI
**Files:** `benchmarks/compare.mjs`, `.github/workflows/speed.yml`, `docs/STACK.md`

- For each pull request, build `main` and the branch into two folders. `overhead.mjs` takes the folder as an argument.
- Run `overhead.mjs` for both, 5 times, alternating. Fail when the branch is more than 5% and 0.05 us slower on any line, in the fastest and the middle run, twice in a row. With the 5% rule alone, equal code fails more than half of the time.
- Also run `wrk` (from apt) against both and put the table in the job summary. Do not fail on it, because shared runners are too noisy.
- Add the `wrk` use in CI to `docs/STACK.md`.

**Prove:** add a 2 us busy loop to `src/http/compile.ts` for a moment. The check must fail.

## S-3 Clean and write a reply in one pass
**Closed without a code change.** The idea was a writer, built at startup from the reply schema with closures. It walks the value once, keeps only the declared fields and writes the JSON text directly. A prototype was slower for most replies on Bun and Node 26, and gave mixed results on Node 22. The numbers are under "Findings".

## S-4 Node: fewer objects per request
**Files:** `src/runtime/node.ts`

Use what S-1 found. Likely places: the `NodeSource` object, the Promise and listeners of the body read, header objects in `send()`, `Buffer.byteLength`, and `writeHead` with an object instead of a flat array.

- Never allocate memory from `content-length` before the bytes arrive. A client can send any number there.

**Tests:** `test/reply.test.ts` and `test/serve.test.ts` pass unchanged. Add: the 1 MB limit, a body that is cut short, a body without `content-length`, a wrong `content-length`, and invalid UTF-8 in JSON, which stays a 400.

## S-5 Web runtimes: less work per request
**Files:** `src/http/web.ts`, `src/app/app.ts`

Use what S-1 found in `WebSource` and `toResponse`. This path serves Bun, Deno and Workers.

**Tests:** the same tests on Node and Bun, and `npm run compat -- deno=latest workerd=latest`.

## S-6 Bun finds fixed paths itself
**Files:** `src/runtime/listen.ts`, `src/app/app.ts`

Give `Bun.serve` a `routes` table for the paths without params, so Bun finds them before our router runs. Add an entry point that takes the route Bun found, so nothing is routed twice. Paths with params keep our router, unless S-1 shows Bun's is faster.

- `drain` must also pass `routes` to `server.reload`, or routed paths stop sending `connection: close` during shutdown.

**Tests:** middleware, CORS, 404, 405 and drain on a fixed path behave as before.

## S-7 Run the benchmark again
**Files:** `benchmarks/`, `README.md`, `PLAN.md`

Newest Node LTS, newest Bun, newest version of every rival, set up as their docs advise for production. Update the tables, the runtime versions, the date and "When to choose something else". Where we still lose, it stays in the table with the reason.

**Prove:** the numbers come from a run that anyone can repeat with `benchmarks/run.sh`.

## Findings

20 December 2026, S-1. Docker on WSL2 with 28 cores, `node:22-bookworm` (Node 22.24), Bun 1.5.0, versions from `setup.sh`. Thousands of requests per second, middle of 3 runs:

| Node 22.24 | Text | GET | POST |
|---|--:|--:|--:|
| Wayu | **55** | 47 | 40 |
| Fastify 5.12 | 54 | **50** | **42** |
| Hono 5.0 | 51 | 32 | 31 |
| Elysia 1.4 | 52 | 32 | 20 |
| Elysia 2.0-rc.10 | 53 | 33 | 28 |

| Bun 1.5 | Text | GET | POST |
|---|--:|--:|--:|
| Wayu | 215 | **158** | 77 |
| Elysia 1.4 | 221 | 86 | 48 |
| Elysia 2.0-rc.10 | **231** | 115 | **79** |
| Hono 5.0 | 222 | 93 | 78 |

Here Wayu is 6% behind Fastify on Node GET, 5% behind on Node POST, and 7% behind Elysia 2 on Bun Text. Node Text and Bun POST are ties (under 5%). Bun GET is a clear lead. The gaps are smaller than in the README, but this machine is not the README's 2-core cloud machine, so S-7 must run the README setup again before the README changes.

`overhead.mjs` on Windows, microseconds per request (core / web / node):

| | Text | GET | POST |
|---|--:|--:|--:|
| Node 22.15 | 0.04 / 4.86 / 0.66 | 1.05 / 6.40 / 1.82 | 1.33 / 12.11 / 3.11 |
| Bun 1.5 | 0.05 / 0.66 / 0.39 | 0.54 / 1.36 / 1.08 | 0.80 / 3.34 / 1.57 |

The "web" column on Node is high because Node's `Request` and `Response` are slow. Node does not use that path.

**The 3 largest causes**

Profiles: `benchmarks/profile.sh`, 5 s each of Text, GET and POST. Samples: Bun about 5,200 per framework, Node about 15,300.

1. **Bun: building the `Response`.** It takes 15.5% of the busy time for Wayu, 9.3% for Hono and 2.6% for Elysia 2. `toResponse` passes a new `{ status, headers }` object every time, and Bun turns that object into headers on each request. On Bun 1.5, one million calls of each:

   | `new Response('hi', ...)` | us per call |
   |---|--:|
   | no init | 0.08 |
   | `{ status: 200 }` | 0.14 |
   | the same init object every time | 0.25 |
   | a new `{ status, headers }` every time | 0.30 |

   A string body already gets `text/plain;charset=utf-8`, so a plain 200 text reply needs no init. That saves about 0.22 us of the 0.32 us Text gap. Reusing an init object saves only 0.05 us. S-5 should leave out the init where the defaults are right, and measure `Response.json` for JSON replies.
2. **Bun: `WebSource`.** Its constructor (`request.url`, `targetOf`) takes 7.7%. Hono's `getPath` costs about the same, so this is a smaller win. Read `request.url` only once, and only when routing needs it.
3. **Node: the gap is not yet explained.** `writev` takes 35% of the samples for both Wayu and Fastify. Framework code is 9.5% of busy time for Wayu and 9.0% for Fastify, which is about 0.1 us of a gap of about 1.3 us. So most of the gap is in how Node's own code is driven, not in Wayu's code. The first suspect is `send()` in `src/runtime/node.ts`: `writeHead` with a header object, and `Buffer.byteLength` before it. S-4 starts by comparing the `node:http` frames of both profiles (`_storeHeader`, `writevGeneric`, `processHeader`) before changing anything.

Elysia 1.4 does not prebuild the `GET /` reply. It spends 2.7% in `Response`, like Elysia 2. So the Text target on Bun stays as it is.

**S-3: one pass is not faster**

24 December 2026, on Windows. Node 26 ran in Docker. Microseconds to clean one reply, write its JSON and turn it into bytes, best of 7 rounds, today / one pass:

| Reply | Node 22.15 | Node 26.15 | Bun 1.5 |
|---|--:|--:|--:|
| 2 fields | 0.23 / 0.20 | 0.17 / 0.21 | 0.11 / 0.16 |
| 10 fields | 0.73 / 0.63 | 0.48 / 0.57 | 0.32 / 0.64 |
| 100 items, 2 fields each | 11.50 / 12.11 | 7.84 / 10.26 | 4.96 / 14.55 |
| 100 items, 10 fields each | 57.92 / 59.88 | 33.93 / 47.80 | 21.03 / 70.45 |
| 1,000 integers | 22.88 / 23.00 | 16.93 / 19.18 | 15.86 / 54.70 |
| 5 KB of text | 4.23 / 3.96 | 2.07 / 3.38 | 0.93 / 0.97 |
| 5 KB of text with quotes | 8.79 / 9.19 | 5.04 / 5.30 | 1.53 / 1.58 |
| 200 Thai letters | 0.67 / 0.53 | 0.51 / 0.39 | 0.34 / 0.48 |

- The built-in `JSON.stringify` is mostly faster than closures that join text, most of all on Bun and on newer Node.
- Where Node gets faster, a small reply saves 0.03 to 0.14 us. A whole GET takes about 13 us in the README run, so that is about 1% or less.
- A second prototype left out `min`, `max`, `format` and the list of problems, so it did less than a real writer must do. It saved up to 0.16 us for an object with 10 fields and up to 12% for a list on Node. On Bun, a list still took 2.5 to 3.1 times as long as today.
- A writer for some runtimes or replies only would mean two versions of the code that drops undeclared fields. The gain is too small for that risk.
- A cheaper loop in the clean step, with `JSON.stringify` as it is, gave no clear gain on Node and was a little slower on Bun.
