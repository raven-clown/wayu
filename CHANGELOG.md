# Changelog

## Unreleased

### Fixed

- Closing the server ends when a client keeps a stream or a request open. What is still open after `grace` is cut, and modules and consumers always stop. The app used to wait forever, or exit with 1 on SIGTERM without stopping them.
- Bun: a handler or a stream that is quiet for more than 10 seconds keeps its connection.
- Client types: a param in a `group` prefix, such as `group('/t/:tenant', ...)`, is part of `params`. The call without it compiled and always failed.
- Client types: `error.code` knows the errors of middleware in `createApp({ use })`. A `switch` that lists every code may need a new case.

## 0.1.2

Fixes from going through all of the code. Please update: one request could stop a Node server on 0.1.0 and 0.1.1.

### Added

- A route can set `deprecated: true` to mark it as going away in the OpenAPI document. The route still works the same.

### Security

- Node: a request line that is not a URL, such as `GET http://[`, gets a 400. It used to stop the process.
- `t.number()` and `t.int()` refuse a long wrong value from a query or a form in one pass. A 200 KB value used to block the server for seconds.
- A reply that cannot be sent becomes a plain 500 and reaches `onError`: a header value with a line break or text outside Latin-1, a status such as 99, or a `Response` that was already used. On Node it used to stop the process or drop the connection.
- A check of a schema library that turns async because it throws gives an error reply. It used to stop the process.

### Fixed

- Client: a call with a signal that is already aborted returns a `network` error without calling the server, and leaves no unhandled rejection.
- Events: a retry no longer leaves a listener behind, and stopping no longer runs a retry that was waiting. Redis delivers it again later, `memoryBroker()` loses it.
- An error no longer keeps `etag`, `content-disposition` and other headers that described the answer that failed. On an unexpected error `cache-control` becomes `no-store`.
- A 422 lists at most 100 problems and cuts very long keys. A 1 MB body could get a 34 MB answer.
- Query lists work with Valibot and Zod 3 arrays, with Zod lists such as `z.array(z.coerce.date())`, and with `t.array()` inside `t.nullable()` and `t.union()`.
- `t.unknown()`, and `t.nullable()` or `t.union()` around `t.optional()`, may be missing, as their types say.
- Node: reading `c.req` with a Host header that is not a host gives a 400. It used to give a 500, or a URL with another path than the one that ran.
- Client: every retry of a PUT or DELETE sends the whole body.
- Client, in process: a timeout or an abort ends the stream of a generator route and the wait for any other body. That is a `network` error now, also over HTTP.
- Events: when a module cannot subscribe to everything, the consumers that did subscribe are stopped.
- `openapi()` keeps a route path such as `/__proto__` as a plain key, and turns every `*` in a path into `{rest}`.

### Changed

- Events: `publish` refuses data that its own schema could not read on arrival, such as the result of `z.date()`. It used to go to the dead letters.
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
