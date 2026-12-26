# How the app fits together

The borrower's side only. Both sides, the admin sites and the reasons are in `ficium-infra`: `docs/architecture` and
`docs/adr`.

```
 browser, iPhone, Android
        │
        ├── app*.ficium.net/*       Cloudflare Worker: static files, no code
        │
        └── app*.ficium.net/api/*   Cloudflare Tunnel ──► Railway: one Node service (server/ runs api/)
                                                              │
              Supabase: Postgres, sign-in, files  ◄───────────┤
              AWS Rekognition, Anthropic, Resend  ◄───────────┤
              the banks' side: signed messages    ◄──────────►┘
```

The browser talks to Supabase for two things: signing in, and sending or viewing one file through a link our API made for
it. Everything else goes through our API.

## Screens

- **Routing** is in `src/app/routes.tsx`. Every page loads on its own and is wrapped in an error screen.
- **Who is signed in** comes from `useAuth()` (`src/features/auth/context/AuthContext.tsx`). It only decides what to show.
  Our server checks the session on every call.
- **Data** is loaded with React Query, in the feature's `hooks` folder, through `src/shared/lib/api.ts`. A failed call is
  an error the screen shows, never an empty list.
- **Phones** run the same screens. What differs is in `src/shared/platform`, and ESLint keeps Capacitor out of the rest.
  See [mobile/README.md](mobile/README.md).

## API

`server/index.ts` is a plain Node HTTP server that gives each file in `api/` its request. `server/routes.ts` lists what is
reachable.

| Path | What |
|---|---|
| `/api/v1/*` | What the app reads and changes. The database is asked *as the client*, so its row rules apply. Start at [BORROWER_API_SERVER.md](BORROWER_API_SERVER.md) |
| `/api/accept-bid`, `/api/request-bids`, `/api/request-bids-bulk`, `/api/request-actions` | Offers, and actions that involve the bank or a co-applicant |
| `/api/kyc` | Identity checks: scan, verify, vault copies |
| `/api/chat`, `/api/market`, `/api/intelligence` | Fixie and the markets page |
| `/api/account` | Closing an account |
| `/api/institution-apply` | An institution asks to join |
| `/api/internal` | Our own jobs, and the signed channel with the banks' side. Not for browsers |

The service holds nothing in memory that matters, so it can run as many copies.

## The banks' side

Clients and banks share no database and no login. `api/_lib/integration` sends and receives the messages defined in
`ficium-integration`: a request goes out, offers and answers come in. Each message is signed, delivered at least once and
applied once. This side keeps its own copy of what arrives, and screens read that copy.

What a bank may know about a client, and when, is a setting of Ficium's admins (`client_info.*`), and the database enforces
it. A bank gets a document only when the client sends it.

## Identity checks

`api/_kyc/verify.ts` reads the ID and the selfie with AWS Rekognition and looks for tampering with an AI model. The
outcome is recorded by the server, never by the app: verified, for a person to review, or rejected.

## Documents

A document goes to the vault's private storage. `api/_lib/handlers/vault-extract.ts` then reads it, and fills in the
financial profile where it is sure enough. Below that it asks for a review.

## Database

`supabase/baseline/schema.sql` is the schema as it stands. `supabase/migrations` holds what came after, one file for each
change, and each records itself. CI builds a database from both, tests the API on it with two clients, and compares it
with the live one.
