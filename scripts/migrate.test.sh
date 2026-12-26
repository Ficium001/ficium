#!/usr/bin/env bash
# scripts/migrate.sh on a throwaway database (schema-baseline.yml, new-environment): APP_DB_DSN=... scripts/migrate.test.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); tree=$(mktemp -d); trap 'rm -rf "$tree"' EXIT
mkdir -p "$tree/scripts" "$tree/supabase/migrations"; cp "$here/migrate.sh" "$tree/scripts/"
cp "$here/../supabase/migrations/"2*.sql "$tree/supabase/migrations/"
migrate() { "$tree/scripts/migrate.sh" "$@"; }
add() { printf 'BEGIN;\n%s\nCOMMIT;\n' "$2" > "$tree/supabase/migrations/$1.sql"; }
is() { [ "$2" = "$3" ] || { echo "FAILED $1: expected '$3', got '$2'" >&2; exit 1; }; echo "ok $1"; }
sql() { psql "$APP_DB_DSN" -XAtq -c "$1"; }

is "a new database lacks nothing" "$(migrate --check)" "0 to apply"
add 29990101000000_one "CREATE TABLE admin.migrate_test (n int); SELECT admin.migration_applied('29990101000000_one');"
is "--check names it and changes nothing" "$(migrate --check | tail -1) $(sql "SELECT to_regclass('admin.migrate_test') IS NULL")" "  29990101000000_one t"
migrate > /dev/null
is "it is applied once" "$(migrate) $(sql "SELECT to_regclass('admin.migrate_test') IS NOT NULL")" "0 to apply t"
add 29990101000001_broken "INSERT INTO admin.migrate_test VALUES (1); SELECT 1/0;"
add 29990101000002_after "INSERT INTO admin.migrate_test VALUES (2); SELECT admin.migration_applied('29990101000002_after');"
if migrate > /dev/null 2>&1; then echo "FAILED: a broken migration passed" >&2; exit 1; fi
is "a failure leaves nothing and stops the rest" "$(sql 'SELECT count(*) FROM admin.migrate_test')" 0
rm "$tree/supabase/migrations/29990101000001_broken.sql"
add 29990101000001_silent "INSERT INTO admin.migrate_test VALUES (3);"
if migrate > /dev/null 2>&1; then echo "FAILED: an unrecorded migration passed" >&2; exit 1; fi
echo "ok a migration that does not record itself is refused"
sql "DROP TABLE admin.migrate_test; DELETE FROM admin.schema_migration WHERE version LIKE '2999%'"
