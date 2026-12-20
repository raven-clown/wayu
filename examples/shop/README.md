# Shop example

Two modules, `orders` and `billing`, in one codebase. The same image runs them together or as two services.

```sh
cd examples/shop
npm install
node main.ts                      # everything in one process, events in memory
```

Node 22.18 or newer runs the `.ts` files as they are. On Node 22.6 to 22.17, add `--experimental-strip-types`.

Until `wayujs` is on npm, use the copy in this repository: run `npm run build && npm link` in the root, then `npm link wayujs` here.

```sh
curl -X POST localhost:3000/orders -H 'content-type: application/json' -d '{"customer":"mali","total":500}'
curl localhost:3000/orders        # {"placed":1,"paid":1}
curl localhost:3000/docs          # the OpenAPI page
```

## What it shows

| File         | What to look at                                                                            |
| ------------ | ------------------------------------------------------------------------------------------ |
| `orders.ts`  | A route with typed errors, a call to billing with `connect`, and publishing `order.placed` |
| `billing.ts` | A route other modules call, and a consumer that charges each order once                    |
| `events.ts`  | The events and the bus: Redis Streams when `REDIS_URL` is set, memory otherwise            |
| `main.ts`    | `select` picks the modules from `MODULES`                                                  |
| `Dockerfile` | One image for every layout                                                                 |
| `k8s/`       | The monolith and the split version for Kubernetes                                          |

## Split it into two services

```sh
docker compose -f ../../compose.dev.yaml up -d --wait     # Redis
REDIS_URL=redis://127.0.0.1:6379 MODULES=billing PORT=3001 ADMIN_PORT=9091 node main.ts
REDIS_URL=redis://127.0.0.1:6379 MODULES=orders BILLING_URL=http://127.0.0.1:3001 node main.ts
```

No code changes. `orders` now calls billing over HTTP, and the events go through Redis.

## Settings

| Variable            | Default | Use                                                          |
| ------------------- | ------- | ------------------------------------------------------------ |
| `MODULES`           | all     | Comma-separated modules to run                               |
| `BILLING_URL`       | none    | Call billing over HTTP instead of in the process             |
| `REDIS_URL`         | none    | Use Redis Streams for events                                 |
| `PORT`              | 3000    | Public port                                                  |
| `ADMIN_PORT`        | 9090    | `/livez`, `/readyz` and `/metrics`                           |
| `CHARGE_MS`         | 20      | How long a fake payment takes                                |
| `EVENT_TAKEOVER_MS` | 30000   | When another replica may take an event that was not finished |

## Not for production as it is

Orders live in memory, so one replica only. A real service saves them in a database and needs an outbox so that no event is lost between saving and publishing. Wayu does not include an outbox yet.
