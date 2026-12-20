# Changelog

## Unreleased

### Note

- The package is named `wayujs` on npm, because npm does not allow `wayu`. The name `wayu` was never published. Import from `wayujs`, `wayujs/client`, `wayujs/redis` and `wayujs/node`.

### Fixed

- The client refuses a path param that is `.` or `..`. Before, `{ name: '..' }` sent the request to another route.
- The `/docs` page loads `@scalar/api-reference` 1.89.0 with an integrity hash, and sends a Content-Security-Policy. The page may only call its own origin and the `servers` in the docs options.

## 0.1.0

The first release.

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
