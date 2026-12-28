#!/usr/bin/env bash
# A country site from nothing, on this machine: a client signs up, sends a document, the site is lost and comes back.
# For throwaway machines only: it deletes the volumes of its own site (ficium-zz).
set -euo pipefail
cd "$(dirname "$0")/../.."
dir="$(mktemp -d)"; host=zz.site.test; net=ficium-zz_default
cat > "$dir/site.env" <<EOF
SITE_COUNTRY=ZZ
SITE_NAME=Testland
SITE_CURRENCY=XOF
SITE_TIMEZONE=Africa/Dakar
SITE_DOMAIN=$host
SITE_PORTAL_URL=https://portal.site.test
MAIN_APP_URL=https://main.site.test
SITE_TLS=internal
HTTPS_PORT=8443
HTTP_PORT=8088
SMTP_HOST=mail
SMTP_PORT=1025
SMTP_USER=
SMTP_PASS=
SMTP_FROM=no-reply@site.test
AI_ENABLED=false
ANTHROPIC_API_KEY=there-but-must-not-be-used
EMAIL_ENABLED=false
KYC_AWS_REGION=
EOF
step() { echo; echo "── $* ($SECONDS s)"; }
fail() { echo "::error title=country site::$*"; for s in api auth storage db rest web; do echo "== $s"; docker logs --tail 40 "ficium-zz-$s-1" 2>&1 | cut -c1-300 || true; done; exit 1; }
ask() { local path="$1"; shift; curl -sk --max-time 20 --resolve "$host:8443:127.0.0.1" "$@" "https://$host:8443$path"; }
is() { [[ "$2" == "$3" ]] || fail "$1: expected '$3', got '${2:0:300}'"; echo "ok  $1"; }
sql() { docker exec ficium-zz-db-1 psql -U supabase_admin -h localhost -d postgres -XAtqc "$1"; }
key() { sed -n "s/^$1=//p" "$dir/secrets.env"; }

step "make the site"
./site/site.sh up "$dir" || fail "up"
made=$SECONDS
docker run -d --name zz-mail --network "$net" --network-alias mail -p 8025:8025 axllent/mailpit:v1.30 >/dev/null

step "a client signs up with the code from the email"
anon="$(key ANON_KEY)"; email=ana@site.test; password='Long-enough-1!'
r="$(ask /auth/v1/signup -H "apikey: $anon" -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"password\":\"$password\",\"data\":{\"full_name\":\"Ana Client\",\"first_name\":\"Ana\",\"last_name\":\"Client\",\"country\":\"Testland\",\"user_type\":\"individual\"}}")"
[[ "$(jq -r .email <<<"$r")" == "$email" ]] || fail "sign-up: $r"
for _ in $(seq 20); do id="$(curl -s localhost:8025/api/v1/messages | jq -r '.messages[0].ID // empty')"; [[ -n "$id" ]] && break; sleep 1; done
code="$(curl -s "localhost:8025/api/v1/message/$id" | jq -r .Text | grep -oE '\b[0-9]{6}\b' | head -1)"
[[ -n "$code" ]] || fail "no code in the email"
ask /auth/v1/verify -H "apikey: $anon" -H 'Content-Type: application/json' -d "{\"type\":\"signup\",\"email\":\"$email\",\"token\":\"$code\"}" | jq -e .access_token >/dev/null || fail "the code was refused"
signin() { ask "/auth/v1/token?grant_type=password" -H "apikey: $anon" -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"password\":\"$password\"}" | jq -r '.access_token // empty'; }
api() { local m="$1" p="$2"; shift 2; ask "/api/v1$p" -X "$m" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' "$@"; }
token="$(signin)"; [[ -n "$token" ]] || fail "can't sign in"
is "her profile" "$(api GET /profile | jq -r .data.full_name)" "Ana Client"

step "a document goes in, is not sent to an AI, and comes out the same"
head -c 20000 /dev/urandom > "$dir/payslip.pdf"
r="$(api POST /vault/documents -d '{"docType":"payslip","fileName":"march.pdf","type":"application/pdf","size":20000}')"
up="$(jq -r '.data.uploadUrl // empty' <<<"$r")"; doc="$(jq -r .data.document.id <<<"$r")"
[[ "$up" == "https://$host/storage/v1/"* ]] || fail "upload link: $r"
is "upload" "$(ask "${up#https://"$host"}" -X PUT -H 'Content-Type: application/pdf' --data-binary "@$dir/payslip.pdf" -o /dev/null -w '%{http_code}')" 200
api POST "/vault/documents/$doc/uploaded" >/dev/null
same() { local link; link="$(api GET "/vault/documents/$doc/link" | jq -r .data.url)"; ask "${link#https://"$host"}" | cmp - "$dir/payslip.pdf" || fail "$1"; echo "ok  $1"; }
same "the same file comes back"
for _ in $(seq 20); do s="$(sql "SELECT extract_status FROM client_vault_document WHERE id='$doc'")"; [[ "$s" == manual_review ]] && break; sleep 1; done
is "a person reads it" "$s" manual_review

step "what must be shut"
is "the database's address, without our key" "$(ask /rest/v1/clients -H "apikey: $anon" -H "Authorization: Bearer $token" -o /dev/null -w '%{http_code}')" 403
is "no country open for requests yet" "$(sql "SELECT string_agg(country || status, ',') FROM admin.market")" ZZdraft
is "her account is in this country's money" "$(api GET /role | jq -r .data.home.currency)" XOF
is "the database can't be reached from outside" "$(docker port ficium-zz-db-1 | wc -l)" 0
is "the pages know this site only" "$(ask /config.js | grep -c "https://$host")" "$(ask /config.js | grep -cE '"(supabaseUrl|publicAppUrl|appUrl|apiUrl)"' || true)"

step "again: an update changes nothing"
before="$(sql 'SELECT count(*) FROM admin.schema_migration')"
./site/site.sh up "$dir" >"$dir/again.log" 2>&1 || { cat "$dir/again.log"; fail "second up"; }
is "migrations" "$(sql 'SELECT count(*) FROM admin.schema_migration')" "$before"

step "backup, lose the machine, restore"
./site/site.sh backup "$dir" "$dir/site.bak" || fail "backup"
if ./site/site.sh restore "$dir" "$dir/site.bak" 2>/dev/null; then fail "restore wrote over a site that has data"; fi
docker rm -f zz-mail >/dev/null
docker compose -p ficium-zz down -v >/dev/null 2>&1
start=$SECONDS
./site/site.sh restore "$dir" "$dir/site.bak" || fail "restore"
token="$(signin)"; [[ -n "$token" ]] || fail "she can't sign in after the restore"
is "her profile is back" "$(api GET /profile | jq -r .data.full_name)" "Ana Client"
same "her file is back"
is "the vault can still be read" "$(sql "SELECT count(*) FROM vault.decrypted_secrets WHERE name='app_service_secret' AND decrypted_secret='$(key APP_SERVICE_SECRET)'")" 1

echo; echo "site made in $made s, restored in $((SECONDS - start)) s"
[[ -z "${GITHUB_STEP_SUMMARY:-}" ]] || echo "Site made in **$made s**, restored from its backup in **$((SECONDS - start)) s**." >> "$GITHUB_STEP_SUMMARY"
docker compose -p ficium-zz down -v >/dev/null 2>&1
