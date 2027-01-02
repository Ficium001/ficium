# A country's own site

For a country whose law keeps its clients' data at home (`docs/COUNTRY_SITES.md`). One machine in the country, with
Docker, runs everything of the borrower's side: pages, API, sign-in, database, files. Any host will do: a local data
centre or a cloud. Nothing goes abroad unless `site.env` says so.

`country-site.yml` builds one from nothing for every change here and every week: a client signs up with the code from
the email, sends a document, the machine is lost, and the backup brings both back. In December 2026: about 2 minutes to
make, half a minute to restore, on GitHub's 4-core machine.

## Make one

1. A Linux machine in the country: 4 cores, 8 GB, an SSD with room for the documents, disk encryption on, ports 80 and
   443 open and nothing else. Docker with Compose 2.24 or later, `git`, `openssl`.
2. Point the address (say `ke.ficium.net`) at it.
3. ```sh
   mkdir -p /srv/ke && cp site/example.env /srv/ke/site.env    # fill it in
   ./site/site.sh up /srv/ke
   ```
4. Keep a copy of `/srv/ke/secrets.env` elsewhere in the country. Without it no backup can be opened.
5. `up` ends with a line for `VITE_COUNTRY_SITES`. Add it to the main site's `deploy/<env>.env` and to the phone build:
   from then on clients see the country in the list. Phones need a release.

## Run it

| | |
|---|---|
| New version | `git pull`, then `up` again. It applies the migrations that are missing. Take a backup first |
| Is it working? | `./site/site.sh check /srv/ke` |
| Backup | `./site/site.sh backup /srv/ke /backups/ke-$(date +%F).bak`, every night from cron, and copy it to a second place **in the country** |
| Restore | On an empty machine, with the same folder: `./site/site.sh restore /srv/ke <file>`. It refuses where the site has data |

A nightly backup means up to a day of data can be lost. One machine means the site is down while it is replaced.

## Before real clients

The machine is the quick part. These stop a country today, on the main site as much as here:

- **The country is a draft.** It opens once `admin.market` has its mobile numbers and an ordinary salary, and
  `admin.product_catalog` its products. No admin screen sets these yet.
- **The ID scan** knows passports of every country, and the ID card of Mauritius only.
- **The bank side** (`ficium-portal-api`, `ficium-portal`, sign-in for staff) isn't in this kit: the country's banks need
  theirs in the country too. `INTEGRATION_*` in `/srv/ke/api.env` connects the two.
- **The central admin can't reach it.** Settings are those of a new database.
- No market news, and no banks' own exchange rates: other currencies go by the daily market rate, which this site fetches from `open.er-api.com`
  (one plain request a day, nothing about a client). If that address is blocked, products work in the country's own currency only. The pages use the phone's own fonts, since Ficium's come from Google.
- Identity checks need AWS regions the country accepts. Without them they stop, and `/api/keepalive` says 503.
