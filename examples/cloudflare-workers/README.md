# Cloudflare Workers example

A small wayux app that runs on Cloudflare Workers. The app is exported as the default export, so Workers calls its fetch handler. There is no `serve()` call and no Node API use.

## Run locally

Install Wrangler, then from this folder run:

```bash
npx wrangler dev
```

Try `GET /health` and `GET /hello/world` on the local address Wrangler prints.

## Deploy

Log in to Cloudflare once, then deploy from this folder:

```bash
npx wrangler login
npx wrangler deploy
```

Wrangler prints the deployed `workers.dev` address. The entry point and compatibility date are set in `wrangler.toml`.
