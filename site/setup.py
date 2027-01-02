"""Makes a country site's database, or brings it up to date, and writes the public settings of its pages.

Run by site.sh. Safe to run again: it applies only the migrations the database lacks.
"""
import json
import os
import subprocess
import sys

sys.path.insert(0, "scripts")
import app_schema_baseline as app  # noqa: E402

env = os.environ
dsn = env["DSN"]


def one(sql: str, *params):
    return app.query_one(dsn, sql, params or None)


def write(sql: str, *params) -> None:
    conn = app.connect(dsn)
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params or None)
    finally:
        conn.close()


for table in ("auth.sessions", "storage.buckets"):
    if not one("SELECT to_regclass(%s)::text", table):
        sys.exit(f"{table} is missing: the sign-in and file services have not finished starting")

if not one("SELECT to_regclass('admin.schema_migration')::text"):
    app.build(dsn, app.ledger_files()[-1], "unused")
    # A new database starts open in Mauritius. This one is for its own country only. It is a draft: people can sign up
    # to try it, and it opens for requests once its rules and products are in (admin.guard_market says what is missing).
    if env["SITE_COUNTRY"] != "MU":
        for table in ("product_limits", "product_catalog", "market"):
            write(f"DELETE FROM admin.{table}")  # nosemgrep: names from the line above
        write("INSERT INTO admin.market (country, name, currency, timezone) VALUES (%s, %s, %s, %s)",
              env["SITE_COUNTRY"], env["SITE_NAME"], env["SITE_CURRENCY"], env["SITE_TIMEZONE"])
else:
    app.apply_after(dsn, app.live_point(dsn))

# The database's own jobs call our API, inside this machine.
for name, value in {
    "integration_dispatch_url": f"{env['API_URL']}/api/internal?op=dispatch",
    "integration_cron_secret": env["CRON_SECRET"],
    "app_service_secret": env["APP_SERVICE_SECRET"],
    "borrower_anon_key": env["ANON_KEY"],
}.items():
    write("SELECT vault.update_secret(id, %s) FROM vault.secrets WHERE name = %s", value, name)
# These call services a country site doesn't have: market news, the quotes of banks in Mauritius, the central admin's queue.
write("SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('market-refresh-4h', 'bom-fx-weekdays', 'admin-outbox-sweep')")

address = f"https://{env['SITE_DOMAIN']}"
site = {"country": env["SITE_COUNTRY"], "name": env["SITE_NAME"], "appUrl": address, "supabaseUrl": address,
        "supabasePublishableKey": env["ANON_KEY"], "portalUrl": env["SITE_PORTAL_URL"]}
subprocess.run(["node", "scripts/write-runtime-config.mjs", "/settings"], check=True, env={
    "PATH": env["PATH"], "VITE_SUPABASE_URL": address, "VITE_SUPABASE_PUBLISHABLE_KEY": env["ANON_KEY"],
    "VITE_PORTAL_URL": env["SITE_PORTAL_URL"], "VITE_PUBLIC_APP_URL": address,
    "VITE_MAIN_APP_URL": env.get("MAIN_APP_URL", ""), "VITE_COUNTRY_SITES": json.dumps([site])})
print("For VITE_COUNTRY_SITES of the main site and of the phone app:\n" + json.dumps(site))
