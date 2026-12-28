# Install, deploy, move

## On your machine

You need Node 24 and a `.env`, from `.env.example`.

```bash
npm ci
npm run dev                      # screens, http://localhost:5173
npm run build:api
doppler run -p ficium-app -c dev -- npm run start:api   # API, http://localhost:8080/api/...
```

A database of your own, made from the files in `supabase/`: `supabase/baseline/README.md`.

## What runs where

| Part | Today | Deploys |
|---|---|---|
| Screens (`dist/`, static files) | Cloudflare Worker `ficium-app-uat` | By itself on every push to `main` (`deploy-cloudflare.yml`) |
| API (`Dockerfile.api`) | Railway, service in `ficium-uat` | By itself on every push to `main` (`railway.json`) |
| Database, sign-in, files | Supabase | By hand, one migration at a time (`supabase/migrations/README.md`) |
| Market data functions | Supabase Edge Functions | By hand ([docs/DEPLOY_EDGE_FUNCTIONS.md](docs/DEPLOY_EDGE_FUNCTIONS.md)) |
| Phone apps | Stores | [docs/mobile/RELEASE.md](docs/mobile/RELEASE.md) |

The address `app*.ficium.net/api/*` goes to the API and everything else to the screens. That routing is in `ficium-infra`.

## Moving to another host

Nothing in the code belongs to a host. You need somewhere to serve files, somewhere to run a container, and Postgres.

1. **Screens.** Build once: `npm run build`. The build holds no settings. Write them for the place it will run:
   `node scripts/write-runtime-config.mjs dist`, with the four public values in `deploy/uat.env`. Serve `dist/` with
   `index.html` for unknown paths, and the headers in `public/_headers`.
2. **API.** `docker build -f Dockerfile.api -t ficium-api .`, then run it with the settings below. It keeps nothing in
   memory that matters, so run as many as you like. Health check: `/healthz`.
3. **One address.** Send `/api/*` to the API and the rest to the screens, on the same domain. Then there is no CORS.
4. **Database.** `supabase/baseline/README.md` makes the schema in an empty database. The app uses Supabase's sign-in,
   file storage and REST layer, so take the hosted service or the self-hosted one.
5. **Phones.** The addresses in `.env.native` are compiled in: a new address needs a release.

## Settings of the API

In Doppler, project `ficium-app`. The code that reads them is `api/_lib/env.ts`. When one that a part of the app needs is
missing, the server says which in its log at start, and the scheduled check (`keepalive.yml`) fails.

| Needed | For |
|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | The database |
| `ANTHROPIC_API_KEY` | Fixie, reading documents, the market page |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `KYC_AWS_REGION`, `KYC_LIVENESS_REGION`, `KYC_FACE_COLLECTION_ID` | Identity checks |
| `RESEND_API_KEY`, `EMAIL_FROM`, `PUBLIC_APP_URL` | Emails, and the links in them |
| `INTEGRATION_*`, `BANKS_OWN_API`, `BANK_API_URL`, `BANK_KEY_ROOT` | The signed contract with the banks' side |
| `ADMIN_SYNC_VERIFY_KEYS` | The admin site |
| `INTERNAL_API_SECRET`, `APP_SERVICE_SECRET`, `CRON_SECRET`, `KYC_SETUP_SECRET` | Calls from our own jobs |

| Optional | |
|---|---|
| `SITE_COUNTRY`, `AI_ENABLED`, `EMAIL_ENABLED` | Only for a country whose data must stay there: `docs/COUNTRY_SITES.md` |
| `ACCOUNT_CLOSURE_RETENTION_YEARS` | Clients can close their account only when this is set, 7 or more |
| `CORS_ALLOWED_ORIGINS` | Sites on another domain that may call the API. The phone apps always may |
| `TRUST_CF_CONNECTING_IP` | `true` only when the Cloudflare Tunnel is the one way in |
| `PORT`, `HOST`, `MAX_BODY_BYTES` | Have defaults |
