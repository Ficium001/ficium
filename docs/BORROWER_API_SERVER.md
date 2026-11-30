# Borrower API on Railway

The `api/*.ts` handlers, written for Vercel, now also run as one Node service
(`server/`), so they can leave Vercel for Railway Singapore behind Cloudflare
Tunnel (ficium-infra ADR 0007). The handlers are unchanged.

| File | Role |
|---|---|
| `server/vercel-adapter.ts` | Vercel-compatible `req.query`, `req.body`, raw-body replay for the signed integration channel, `res.status/json/send/redirect`, 4.5 MiB body cap |
| `server/routes.ts` | The 11 routes, explicit. `server/routes.test.ts` fails if a handler in `api/` is missing here |
| `server/index.ts` | HTTP server: `/healthz`, 30 s handler timeout (Vercel parity), `Cache-Control: no-store`, request ids, JSON error logs with no detail leaked to clients, graceful SIGTERM drain |
| `Dockerfile.api`, `railway.json` | Image and Railway deploy settings |

## Run locally

```sh
npm run build:api
doppler run -p ficium-app -c dev -- npm run start:api   # http://localhost:8080/api/...
```

## Environment

Same variables as the Vercel project (Doppler `ficium-app`), plus:

| Name | Default | Notes |
|---|---|---|
| `PORT` | 8080 | Railway sets it |
| `HOST` | `::` | Dual-stack; falls back to IPv4 where IPv6 is missing |
| `TRUST_CF_CONNECTING_IP` | off | Set `true` only once public networking is off and the Tunnel is the only way in. Then Cloudflare's `CF-Connecting-IP` replaces any client-sent `X-Forwarded-For`, so per-IP rate limits cannot be dodged |
| `CORS_ALLOWED_ORIGINS` | native shells | Add `https://app-uat.ficium.net` (UAT) / `https://app.ficium.net` (prd) when the frontend calls `api*.ficium.net` cross-origin |

`VERCEL_ENV` is unset on Railway, so the preview guard in `api/_lib/env.ts`
is inert there. That is intended: UAT and production are separate Railway
projects with separate Doppler configs, and UAT never holds the production
service key.

## Deploy (UAT first)

1. Railway project `ficium-uat` → new service from this repo. `railway.json`
   selects `Dockerfile.api` and the `/healthz` check.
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
