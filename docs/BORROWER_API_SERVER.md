# Borrower API on Railway

The `api/*.ts` handlers, written for Vercel, now also run as one Node service
(`server/`), so they can leave Vercel for Railway Singapore behind Cloudflare
Tunnel (ficium-infra ADR 0007). The handlers are unchanged.

| File | Role |
|---|---|
| `server/vercel-adapter.ts` | Vercel-compatible `req.query`, `req.body`, raw-body replay for the signed integration channel, `res.status/json/send/redirect`, 4.5 MiB body cap |
| `server/routes.ts` | The routes, explicit. `server/routes.test.ts` fails if a handler in `api/` is missing here |
| `server/index.ts` | HTTP server: `/healthz`, 30 s handler timeout (Vercel parity), `Cache-Control: no-store`, request ids, JSON error logs with no detail leaked to clients, graceful SIGTERM drain |
| `Dockerfile.api` | The image. How it runs on Railway: `ficium-infra` `pipeline/railway/railway.ts` |
| `deploy/pipeline.json` | What a merge to `main` puts on UAT: App DB migrations, this API, the app |

## Run locally

```sh
npm run build:api
doppler run -p ficium-app -c dev -- npm run start:api   # http://localhost:8080/api/...
```

## `/api/v1`: what the app reads and changes

The app talks to this API and never to the database. Code: `api/v1.ts` and one file per subject in `api/_v1/`.

| File | What |
|---|---|
| `kernel.ts` | Routing, sign-in, checked input, refusals. Read this first |
| `everyone.ts` | The same for everybody, no sign-in: settings, products, markets, oldest phone app allowed. Kept for a minute |
| `account.ts`, `advisor.ts`, `alerts.ts`, `dossier.ts`, `finance.ts`, `identity.ts`, `marketplace.ts`, `requests.ts`, `vault.ts` | One subject each |
| `audit.ts` | The activity log. What the API does itself, it writes down itself |
| `files.ts` | Links to send or read one file, for a few minutes. Files never pass through the API |

Rules:

- **Two locks.** An operation names its columns and checks its input, and then asks the database *as the borrower*, with
  the token the app sent. Postgres checks that token and applies its row rules. Never use the service key for that.
- **One door.** The database's public address answers this API only: each call carries a key, which the server reads
  from the database with its service key (`20261226090000_only_our_api.sql`). A browser with a borrower's session gets
  403 there. New key: `DELETE FROM private.our_api_key`; the servers pick it up by themselves. Open the door again:
  `ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';`
- **Words.** `error` is for the borrower to read. Our own database rules speak for themselves (`RAISE EXCEPTION`);
  Postgres's messages never leave the server.
- **Compatible.** Phones keep an old app for months. Add to an operation; never take away. A change that would break an
  installed app goes in `/api/v2`, next to this one.

A new operation needs a call in `server/v1.db.test.ts`: the test fails for one it never used. It runs in CI on a database
made from `supabase/`, with two borrowers, and checks that the second gets nothing of the first's. To run it yourself, see
the top of that file.

## Environment

Same variables as the Vercel project (Doppler `ficium-app`), plus:

| Name | Default | Notes |
|---|---|---|
| `SUPABASE_PUBLISHABLE_KEY` | `VITE_SUPABASE_PUBLISHABLE_KEY` | What `/api/v1` uses, with the borrower's token. Public |
| `PORT` | 8080 | Railway sets it |
| `HOST` | `::` | Dual-stack; falls back to IPv4 where IPv6 is missing |
| `TRUST_CF_CONNECTING_IP` | off | Set `true` only once public networking is off and the Tunnel is the only way in. Then Cloudflare's `CF-Connecting-IP` replaces any client-sent `X-Forwarded-For`, so per-IP rate limits cannot be dodged |
| `CORS_ALLOWED_ORIGINS` | native shells | Add `https://app-uat.ficium.net` (UAT) / `https://app.ficium.net` (prd) when the frontend calls `api*.ficium.net` cross-origin |

`VERCEL_ENV` is unset on Railway, so the preview guard in `api/_lib/env.ts`
is inert there. That is intended: UAT and production are separate Railway
projects with separate Doppler configs, and UAT never holds the production
service key.

## Deploy (UAT first)

1. A merge to `main` deploys to UAT by itself once its checks pass: App DB migrations, then this API, then the
   app (`ficium-infra` `docs/PIPELINE.md`). Never apply a migration by hand first.
2. Doppler `ficium-app` / `uat` → sync to that service.
3. Public networking **off**. The service is reached only through the
   `cloudflared` service in the same project (`api-uat.ficium.net`).
4. Production: same in `ficium-prd`, with **2 replicas**. The service holds no
   state in memory, so replicas are safe.

## Still to do for the cutover

- The web app calls `/api/...` on its own origin. On Cloudflare the app and
  the API are separate hostnames, so the app needs its API base URL from the
  per-environment runtime config, plus the CORS origins above.
- `.github/workflows/keepalive.yml` still pings `ficium.vercel.app`; point it
  at `api*.ficium.net/api/keepalive` after cutover.
- Retire `vercel.json` functions once production runs on Railway.
