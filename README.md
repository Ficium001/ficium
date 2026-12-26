# Ficium App

The borrower's side of Ficium, a reverse-banking marketplace for Mauritius. A client posts what they need once, licensed
institutions answer with offers, and the client chooses.

| | |
|---|---|
| Web | [app-uat.ficium.net](https://app-uat.ficium.net) (UAT). `app.ficium.net` is kept for production |
| Phones | iOS and Android: the same code in a native shell, [docs/mobile](docs/mobile/README.md) |
| Screens | React 19, TypeScript, Vite 8, Tailwind 4, React Query 5 |
| API | Node 24, one service, `api/` and `server/` |
| Data | Supabase: Postgres, sign-in and files |
| Hosting | Screens on Cloudflare Workers, API on Railway behind a Cloudflare Tunnel, settings in Doppler |

## Start

```bash
npm ci
cp .env.example .env    # fill in the values
npm run dev             # http://localhost:5173
```

Before you push: `npx tsc -b && npm run lint && npm test && npm run build`. CI runs the same, and more.

[INSTALLATION.md](INSTALLATION.md) covers the API, deploying, and moving to another host.

## Where things are

| Folder | What |
|---|---|
| `src/app`, `src/core` | Routes, the phone app's lock, update screen, error screens |
| `src/features` | Before signing in: marketing, sign-in, legal, invitations |
| `src/individual/<feature>` | One folder for each feature: `pages`, `components`, `hooks`, `api` ([the pattern](docs/MODULE_PATTERN.md)) |
| `src/shared` | What several features use. `shared/ui` is the design system ([SKIN.md](docs/SKIN.md)), `shared/platform` everything that differs on a phone |
| `api/_v1` | What the app reads and changes ([rules](docs/BORROWER_API_SERVER.md)) |
| `api/_kyc` | Identity checks |
| `api/_lib/integration` | The signed contract with the banks' side (`ficium-integration`) |
| `server` | Runs `api/` as one Node service |
| `supabase` | Database: `baseline` is the schema as it stands, `migrations` what came after |
| `android`, `ios` | The native shells |

## Rules

- **The app has no database client.** Screens go through our API with `api` from `src/shared/lib/api.ts`. ESLint refuses
  anything else.
- **Two sides, one contract.** Clients live here, banks in `ficium-portal`. They share no database and no login. Only
  signed messages pass between them.
- **Secrets stay on the server**, in Doppler. A `VITE_` name reaches the browser, so CI refuses a secret under one.
- **Never say more than we know.** A failed load says so and never shows as empty. Nothing recommends a bank, a product or
  a time to act.
- **Installed apps are old apps.** Add to the API, never take away.

## More

| | |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How it fits together |
| [docs/DEPLOY_EDGE_FUNCTIONS.md](docs/DEPLOY_EDGE_FUNCTIONS.md) | Market data, and how to deploy it |
| `ficium-infra`, `docs/architecture` and `docs/adr` | The whole platform, and why it is built this way |
| `ficium-docs` | The Knowledge Centre: every table and column, and process flowcharts |
| [docs/archive](docs/archive/README.md) | How it was. Not maintained |
