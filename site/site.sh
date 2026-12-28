#!/usr/bin/env bash
# One country's site on one machine (site/README.md).
#
#   site.sh up      <folder>          make it, or bring it to this version of the code
#   site.sh check   <folder>          is it working?
#   site.sh backup  <folder> <file>   everything, encrypted with BACKUP_KEY
#   site.sh restore <folder> <file>   on a machine where this site has no data yet
set -euo pipefail
trap 'echo "site: stopped at line $LINENO" >&2' ERR
usage() { sed -n '4,7s/^# \{0,3\}//p' "$0" >&2; exit 2; }
fail() { echo "site: $*" >&2; exit 1; }
[[ $# -ge 2 ]] || usage
here="$(cd "$(dirname "$0")" && pwd)"; cmd="$1"; SITE_DIR="$(cd "$2" && pwd)"; file="${3:-}"
export SITE_DIR
[[ -f "$SITE_DIR/site.env" ]] || fail "$SITE_DIR/site.env not found (start from site/example.env)"
setting() { cat "$SITE_DIR/site.env" "$SITE_DIR/secrets.env" 2>/dev/null | sed -n "s/^$1=//p" | tail -1 || true; }

for k in SITE_COUNTRY SITE_NAME SITE_CURRENCY SITE_TIMEZONE SITE_DOMAIN SITE_PORTAL_URL SITE_TLS SMTP_HOST SMTP_PORT SMTP_FROM; do
  [[ -n "$(setting $k)" ]] || fail "$k is empty in site.env"
done
[[ "$(setting SITE_COUNTRY)" =~ ^[A-Z]{2}$ ]] || fail "SITE_COUNTRY must be two capital letters"
[[ "$(setting SITE_DOMAIN)" =~ ^[a-z0-9.-]+$ ]] || fail "SITE_DOMAIN must be a plain address, without https://"
for k in AI_ENABLED EMAIL_ENABLED; do [[ "$(setting $k)" =~ ^(true|false)$ ]] || fail "$k must be true or false: somebody has to decide"; done
SITE_KEY="$(setting SITE_COUNTRY | tr '[:upper:]' '[:lower:]')"; export SITE_KEY

secrets() {
  [[ -f "$SITE_DIR/secrets.env" ]] && return
  local jwt; jwt="$(openssl rand -hex 32)"
  b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
  # The two keys the services know each other by: a token per role, for ten years.
  key() {
    local body; body="$(printf '{"alg":"HS256","typ":"JWT"}' | b64).$(printf '{"role":"%s","iss":"ficium","iat":%d,"exp":%d}' "$1" "$(date +%s)" "$(($(date +%s) + 315360000))" | b64)"
    printf '%s.%s' "$body" "$(printf %s "$body" | openssl dgst -sha256 -hmac "$jwt" -binary | b64)"
  }
  (umask 077; cat > "$SITE_DIR/secrets.env" <<EOF
# Made once, by site.sh. Never in git. Losing this file loses the site; keep a copy somewhere else in the country.
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$jwt
ANON_KEY=$(key anon)
SERVICE_ROLE_KEY=$(key service_role)
APP_SERVICE_SECRET=$(openssl rand -hex 32)
CRON_SECRET=$(openssl rand -hex 32)
BACKUP_KEY=$(openssl rand -hex 32)
EOF
  )
  echo "made $SITE_DIR/secrets.env: keep a copy somewhere safe, in the country"
}
dc() { docker compose -f "$here/compose.yml" --env-file "$SITE_DIR/site.env" --env-file "$SITE_DIR/secrets.env" "$@"; }
# In a volume, as it is on disk. No network, so nothing can go anywhere.
volume() { docker run --rm -i --network none -v "ficium-${SITE_KEY}_$1:/v" --entrypoint sh supabase/postgres:17.6.1.121 -c "$2"; }

services() {
  dc up -d --wait db
  # The file and sign-in services make their own tables first, which ours are built on.
  dc up -d --wait web auth storage
  if [[ "$(setting SITE_TLS)" == internal ]]; then
    for _ in $(seq 30); do dc exec -T web cat /data/caddy/pki/authorities/local/root.crt > "$SITE_DIR/ca.crt" 2>/dev/null && break; sleep 1; done
  fi
}
serve() {
  dc up -d --wait rest api
  dc restart rest >/dev/null            # it reads the tables when it starts
  dc up -d --wait rest api
  check
}
ask() { dc exec -T api node -e 'fetch(process.argv[1]).then(async (r) => { console.log(r.status, (await r.text()).slice(0, 300)); process.exit(r.ok ? 0 : 1); }, (e) => { console.log(String(e.cause ?? e)); process.exit(1); })' "$1"; }
check() {
  local at; at="https://$(setting SITE_DOMAIN)" bad=0
  for path in / /config.js /api/v1/settings /auth/v1/health /storage/v1/status; do
    if out="$(ask "$at$path")"; then echo "ok    $path"; else echo "FAILS $path: $out"; bad=1; fi
  done
  out="$(ask "$at/api/keepalive")" || echo "note  /api/keepalive: $out (docker logs of the api say which settings are missing)"
  return $bad
}

case "$cmd" in
  up)
    secrets; touch "$SITE_DIR/ca.crt"
    dc build
    services
    dc run --rm -T setup
    serve
    ;;
  check) check ;;
  backup)
    [[ -n "$file" ]] || usage
    [[ -e "$file" ]] && fail "$file exists"
    tmp="$(mktemp -d "$SITE_DIR/.backup.XXXXXX")"; trap 'rm -rf "$tmp"' EXIT
    # The whole server as one consistent copy, while it runs; then the files, which are only ever added before their row.
    dc exec -T db pg_basebackup -h 127.0.0.1 -U supabase_admin -D - -Ft -X fetch --checkpoint=fast > "$tmp/db.tar"
    volume db-keys 'tar -C /v -cf - .' > "$tmp/keys.tar"
    volume files 'tar -C /v -cf - .' > "$tmp/files.tar"
    BACKUP_KEY="$(setting BACKUP_KEY)"; export BACKUP_KEY
    tar -C "$tmp" -czf - db.tar keys.tar files.tar | openssl enc -aes-256-ctr -pbkdf2 -iter 200000 -salt -pass env:BACKUP_KEY > "$file.part"
    openssl dgst -sha256 -hmac "$BACKUP_KEY" -r "$file.part" | cut -d' ' -f1 > "$file.hmac"
    mv "$file.part" "$file"
    echo "wrote $file ($(du -h "$file" | cut -f1)) and $file.hmac"
    ;;
  restore)
    [[ -f "$file" && -f "$file.hmac" ]] || fail "need the backup and its .hmac"
    [[ -f "$SITE_DIR/secrets.env" ]] || fail "need this site's own secrets.env"
    for v in db files; do ! docker volume inspect "ficium-${SITE_KEY}_$v" >/dev/null 2>&1 || fail "this site already has data here (volume ficium-${SITE_KEY}_$v). Nothing was changed."; done
    BACKUP_KEY="$(setting BACKUP_KEY)"; export BACKUP_KEY
    [[ "$(openssl dgst -sha256 -hmac "$BACKUP_KEY" -r "$file" | cut -d' ' -f1)" == "$(cat "$file.hmac")" ]] || fail "the backup is damaged, or not made with this site's key"
    touch "$SITE_DIR/ca.crt"
    dc build
    dc create db storage >/dev/null       # makes the volumes, starts nothing
    tmp="$(mktemp -d "$SITE_DIR/.restore.XXXXXX")"; trap 'rm -rf "$tmp"' EXIT
    openssl enc -d -aes-256-ctr -pbkdf2 -iter 200000 -pass env:BACKUP_KEY -in "$file" | tar -C "$tmp" -xzf -
    volume db 'tar -C /v -xpf - && chmod 700 /v && chown -R postgres:postgres /v' < "$tmp/db.tar"
    volume db-keys 'rm -rf /v/* && tar -C /v -xpf -' < "$tmp/keys.tar"
    volume files 'tar -C /v -xpf -' < "$tmp/files.tar"
    services
    dc run --rm -T setup
    serve
    ;;
  *) usage ;;
esac
