# Deno example

A small wayux app running on Deno. The `deno.json` import map resolves `wayux` from npm, and the app reads its ports with `Deno.env.get`.

## Run

From this folder:

```bash
deno task start
```

That runs `deno run --allow-net --allow-env main.ts`. The app listens on port 8000 and the admin port on 9090 by default. Override them with `PORT` and `ADMIN_PORT`.

Try `GET /health` and `GET /hello/world`, and check the admin port for `/livez` and `/readyz`.

## Check

```bash
deno task check
```
