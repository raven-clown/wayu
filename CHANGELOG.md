# Changelog

## Unreleased

### Added

- A route can set `deprecated: true` to mark it as going away in the OpenAPI document. The route still works the same.

### Fixed

- `openapi()` keeps a route path such as `/__proto__` as a plain key, and turns every `*` in a path into `{rest}`.

### Changed

- The GitHub release also has `<file>.sigstore.json`, a signed provenance that `gh attestation verify` checks.
- Client results always include a `Headers` instance (empty after a network error) instead of `Headers | null`.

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
