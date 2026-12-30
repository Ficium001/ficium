# A country whose data must stay there

To make a site: [`site/README.md`](../site/README.md), one command. This page is what the app and its API do about it.

One app and one code base. Most countries share the main site. A country whose law keeps its clients' data at home gets
its own site: address, API, database, files and sign-in. The app asks for the country before any detail, and from then on
talks to that site only. With no country site set up, nothing is asked and nothing changes.

## What the app needs

`VITE_COUNTRY_SITES`, a JSON list, the same for the web (`deploy/<env>.env`) and the phone build. Public values only;
`scripts/country-sites.mjs` refuses the rest, and two countries on one address or database.

```json
[{ "country": "KE", "name": "Kenya", "appUrl": "https://ke.example.net", "supabaseUrl": "https://db.ke.example.net",
   "supabasePublishableKey": "sb_publishable_..." }]
```

`apiUrl` (else `appUrl`) and `portalUrl` are optional. `VITE_MAIN_SITE_NAME` names the main site in the list
("Mauritius"). The web deploy of a country's site also needs `VITE_MAIN_APP_URL`, to offer the way back.

- The phone app remembers the country, and keeps one session per site. A new country needs a release, since its addresses
  are in the app's security policy; its link domain also goes in the Android and iOS projects.
- Sites share no accounts: somebody with an account in two countries has two.

## What that site's API needs

| Setting | |
|---|---|
| `SITE_COUNTRY` | Two letters. From then on nothing below has a default |
| `AI_ENABLED` | `true` only if clients' messages and documents may go to Anthropic. `false`: no Fixie, and people read the documents |
| `EMAIL_ENABLED` | `true` only if emails may go through Resend. `false`: none is sent |
| `KYC_AWS_REGION`, `KYC_LIVENESS_REGION`, `KYC_FACE_COLLECTION_ID` | Where faces and ID cards are checked. Not set: checks stop, never elsewhere |

`/api/keepalive` answers 503 until each has been decided.

## Not covered by a setting yet

A site made with `site/` keeps sign-in emails, backups and logs in the country and doesn't pass through Cloudflare; one
hosted elsewhere has to settle those itself. Check for each country: who can read from abroad (the admin sites), and the bank side, which needs its own copy in the country. Clients already on
the main site have to be moved, which has no tool yet.
