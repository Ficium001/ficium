import { Env, missingSettings } from "./_lib/env.js";
import { Response } from "./_lib/response.js";
import { readDrift } from "./_lib/schema-drift.js";

export const config = { runtime: "nodejs" };

/**
 * Called every six hours by the GitHub keepalive workflow. Keeps Supabase's free plan from pausing the database, and
 * finds two things nobody would notice. Each answers 503, which fails the workflow; the names go to the server log only.
 *
 *   SCHEMA_DRIFT      a migration this deployment was built with is not applied (_lib/schema-drift.ts)
 *   SETTINGS_MISSING  a setting a part of the app needs was never filled in (_lib/env.ts)
 */
// Public on purpose (the GitHub keepalive workflow calls it without credentials), so it must give
// nothing away and must not let a flood of requests turn into a flood of database calls.
const CACHE_MS = 60_000;
const PROBLEMS = {
  PING_FAILED: ["DB ping failed", 502],
  SCHEMA_DRIFT: ["A database migration has not been applied", 503],
  SETTINGS_MISSING: ["A setting of this environment is missing", 503],
} as const;
let last: { at: number; problem: keyof typeof PROBLEMS | null; ms: number } | null = null;

export default async function handler(_req: any, res: any): Promise<void> {
  const cached = last && Date.now() - last.at < CACHE_MS;
  if (!cached) {
    const found = await look();
    if (!found) return Response.error(res, "Not configured", 503, "NOT_CONFIGURED");
    last = found;
  }
  const { problem, ms } = last!;
  if (problem) {
    const [message, status] = PROBLEMS[problem];
    return Response.error(res, message, status, problem);
  }
  return Response.ok(res, { ok: true, ms, ...(cached && { cached }) });
}

async function look(): Promise<NonNullable<typeof last> | null> {
  const url = Env.supabaseUrl();
  const key = Env.supabaseServiceKey();
  if (!url || !key) return null;

  const start = Date.now();
  let ok = false;
  try {
    // The app's public settings: proves the database is awake and reads nothing private.
    const r = await fetch(`${url}/rest/v1/rpc/app_settings`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(10_000),
    });
    ok = r.ok;
  } catch (e) {
    console.error("[keepalive] ping error:", e instanceof Error ? e.message : e);
  }
  const ms = Date.now() - start;
  if (!ok) return { at: Date.now(), problem: "PING_FAILED", ms };
  // Only when the database answered: not being able to ask is not drift.
  const drift = await readDrift(url, key);
  if (drift?.length) console.error("ALERT schema drift: merged but not applied:", drift.join(", "));
  const settings = missingSettings();
  if (settings.length) console.error("ALERT settings missing:", settings.join(", "));
  return { at: Date.now(), problem: drift?.length ? "SCHEMA_DRIFT" : settings.length ? "SETTINGS_MISSING" : null, ms };
}
