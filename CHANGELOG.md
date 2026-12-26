# Changelog

## Unreleased

### Changed

- Client results always include a `Headers` instance (empty after a network error) instead of `Headers | null`.

### Fixed

- The `date` and `date-time` formats in `t.string` reject invalid dates, times and UTC offsets, such as February 30 or `25:00`. This also applies to replies with `returns` and to events.

## 0.1.3

Fixes from going through all of the code. Most apps need no change. Set a higher `grace` if you have requests or streams that run longer than 20 seconds, because closing the server now cuts them. If a `group` prefix has a param, TypeScript now checks it: send it as a string, and remove a `@ts-expect-error` you added for it.

### Fixed

- Closing the server ends when a client keeps a stream or a request open. After `grace` (20 seconds) the rest is cut, and modules and consumers stop. That is true for `close()` too. The app used to wait forever, or exit with 1 on SIGTERM without stopping them. On SIGTERM, modules get 3 more seconds to stop. Deno and Bun before 1.4 cannot cut a connection, so there the app only stops waiting.
- Bun: a handler or a stream may be quiet for 255 seconds, the most Bun allows. The connection used to drop after 10.
- Client types: a param in a `group` prefix, such as `group('/t/:tenant', ...)`, is part of `params`. The call without it compiled and always failed.
- Client: a header of one call replaces a shared header that is written in another letter case. Both were sent, joined by a comma.
- Client: a connection that breaks halfway through a good reply gives `network`, not `bad_response` with status 200.
- `toNodeHandler` answers with a 500 and an error in `onError` when a body parser in front of it already read the body. The request used to wait forever.
- Events: every retry gets the event as it was published, without the changes of the try before.
- `memoryBroker`: when two apps share it, stopping one no longer takes the events away from the other.
- `redisBroker`: a `takeover` below 2,000 that is an odd number works. No event was handled before.
- A field or a path param may be called `constructor` or `toString`. A body without the optional field was refused, and so was every path with such a param that is not in `params`.
- OpenAPI leaves out a `pattern` with flags such as `i`, because the document cannot say them. The server still checks it.
- A module called `bus` counts for readiness next to the real bus.
- `serve`: `url` works for an IPv6 `hostname`, and `close()` removes the signal listeners. A SIGTERM after that ends the process as it does without Wayu.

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
