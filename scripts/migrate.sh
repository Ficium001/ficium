#!/usr/bin/env bash
# Applies the App DB migrations a database has not run yet, in file order. Each is one transaction and
# records itself (admin.schema_migration), so a failed one leaves nothing behind and stops the run.
# The delivery pipeline runs this before each deployment (deploy/pipeline.json).
#
#   APP_DB_DSN=postgresql://postgres...:5432/postgres scripts/migrate.sh           direct or session connection
#   APP_DB_DSN=...                                    scripts/migrate.sh --check   say what is missing, change nothing
#
# For an existing database only. A new one starts from supabase/baseline (its README).
set -euo pipefail
cd "$(dirname "$0")/../supabase/migrations"
: "${APP_DB_DSN:?set APP_DB_DSN}"
sql() { psql "$APP_DB_DSN" -X -q -v ON_ERROR_STOP=1 "$@"; }

[ "$(sql -Atc "SELECT to_regclass('admin.schema_migration') IS NOT NULL")" = t ] ||
  { echo "this database has no ledger: build it from supabase/baseline" >&2; exit 1; }
applied=$(sql -Atc 'SELECT version FROM admin.schema_migration')

pending=()
for file in 2*_*.sql; do
  version=${file%.sql}
  # The ledger starts here (scripts/check-migrations.mjs); older files are history.
  [[ $version < 20261116120000 ]] || grep -qxF "$version" <<< "$applied" || pending+=("$version")
done

echo "${#pending[@]} to apply"
for version in "${pending[@]}"; do
  if [ "${1:-}" = --check ]; then echo "  $version"; continue; fi
  echo "applying $version"
  sql -f "$version.sql"
  [ "$(sql -v v="$version" -At <<< "SELECT count(*) FROM admin.schema_migration WHERE version = :'v'")" = 1 ] ||
    { echo "$version ran but did not record itself" >&2; exit 1; }
done
