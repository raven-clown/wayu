# Changelog

## Unreleased

### Added

- A route can set `deprecated: true` to mark it as going away in the OpenAPI document. The route still works the same.

### Fixed

- Node: a request line that is not a URL, such as `GET http://[`, gets a 400. It used to stop the process.
- A reply that cannot be sent becomes a plain 500 and reaches `onError`: a header value with a line break or text outside Latin-1, or a status outside 100 to 999. On Node it used to stop the process or drop the connection.
- `t.number()` and `t.int()` refuse a long wrong value from a query or a form in one pass. A 200 KB value used to block the server for seconds.
- Client: a call with a signal that is already aborted returns a `network` error without calling the server, and leaves no unhandled rejection.
- Events: `publish` refuses data that would read differently when it arrives, such as the result of a transform. It used to arrive changed or go to the dead letters.
- Events: a retry no longer leaves a listener behind, and stopping no longer runs a retry that was waiting.
- A path whose own route lacks the method falls back to a wider route that has it. With `GET /*` and `POST /login`, `GET /login` is no longer a 405.
- An error no longer keeps `etag`, `content-disposition` and other headers of the answer that failed, and a `cache-control` becomes `no-store`.
- A 422 lists at most 100 problems. A 1 MB body could get a 34 MB answer.
- Query lists work with Valibot, with Zod lists such as `z.array(z.coerce.date())`, and inside `t.nullable()` and `t.union()`.
- `t.unknown()`, and `t.nullable()` or `t.union()` around `t.optional()`, may be missing, as their types say.
- Node: reading `c.req` with a Host header that is not a host gives a 400. It used to give a 500, or a URL with another path than the one that ran.
- Client: every retry of a PUT or DELETE sends the whole body.
- Client, in process: a timeout or an abort also stops a reply that has started. A body that stops part-way because of one is a `network` error, not `bad_response`.
- Events: when a module cannot subscribe to everything, the consumers that did subscribe are stopped.
- `openapi()` keeps a route path such as `/__proto__` as a plain key, and turns every `*` in a path into `{rest}`.

### Changed

- The GitHub release also has `<file>.sigstore.json`, a signed provenance that `gh attestation verify` checks.

## 0.1.1

The same code as 0.1.0. Only the way it is published changes.

### Changed

- CI builds and publishes the package on GitHub, so npm shows where the package came from (provenance).
- The GitHub release has the package file and its SHA-256 checksum.

## 0.1.0

The first release. On npm the package is `wayux`, because npm does not allow the name `wayu`. Import from `wayux`, `wayux/client`, `wayux/redis` and `wayux/node`.

### Added

- Routes with typed params, query, body, replies and errors. Undeclared fields never leave the server.
- Middleware that runs top to bottom, only where you list it, and adds typed values to `c`.
- A typed client: `createClient<typeof app>(url)` and `api['GET /users/:id'](...)`, with typed errors.
- Schemas with `t`, or with Zod, Valibot and ArkType through Standard Schema.
- An OpenAPI document with every declared error.
- Modules with `defineModule`, and `select` to run only the modules named in `MODULES`.
- `connect` to call a module in the same process, or over HTTP once its URL is set.
- Events with `event`, `on` and `bus.publish`, in memory or on Redis Streams. Delivery is at least once, with retries and dead letters.
- Runs on Node, Bun and Deno with `serve`, and on Cloudflare Workers by exporting the app.
- On Node, Bun and Deno: a private admin port with `/livez`, `/readyz` and Prometheus `/metrics`, and graceful shutdown on SIGTERM.
- W3C trace context across calls and events.
- CORS, a 1 MB body limit by default, and a plain 500 for unexpected errors.
- The client refuses a path param that is `.` or `..`, so `{ name: '..' }` cannot reach another route.
- The `/docs` page loads `@scalar/api-reference` 1.89.0 with an integrity hash. Wayu serves the page with a Content-Security-Policy. The page may only call its own origin and the `servers` in the docs options.
