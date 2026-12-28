#!/usr/bin/env node
/**
 * Writes <dist>/config.js for one environment, at deploy time, from the
 * environment variables Doppler provides. The JS bundle itself is not
 * rebuilt, so the build that passed UAT is the build that reaches production.
 *
 *   node scripts/write-runtime-config.mjs dist
 *
 * Only the allowlisted PUBLIC keys below are ever written, and the script
 * refuses a value that looks like a secret (a Supabase secret or
 * service_role key), because config.js is served to every visitor.
 */
import { writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { countrySites, publishableKey } from "./country-sites.mjs";

const KEYS = {
  supabaseUrl: { env: "VITE_SUPABASE_URL", kind: "url", required: true },
  supabasePublishableKey: { env: "VITE_SUPABASE_PUBLISHABLE_KEY", kind: "publishable-key", required: true },
  portalUrl: { env: "VITE_PORTAL_URL", kind: "url", required: true },
  publicAppUrl: { env: "VITE_PUBLIC_APP_URL", kind: "url", required: false },
  mainAppUrl: { env: "VITE_MAIN_APP_URL", kind: "url", required: false },
  mainSiteName: { env: "VITE_MAIN_SITE_NAME", kind: "name", required: false },
};

function fail(msg) {
  console.error(`write-runtime-config: ${msg}`);
  process.exit(1);
}

function checkUrl(name, value) {
  let u;
  try { u = new URL(value); } catch { fail(`${name} is not a URL`); }
  if (u.protocol !== "https:") fail(`${name} must be https`);
  if (u.username || u.password) fail(`${name} must not contain credentials`);
  return u.origin;
}

/** Runs a check that throws, and stops the deploy with its message. */
function orFail(check) {
  try { return check(); } catch (e) { return fail(e.message); }
}

const dist = process.argv[2];
if (!dist || !existsSync(dist)) fail(`build directory "${dist ?? ""}" not found (run the build first)`);

const out = {};
for (const [key, spec] of Object.entries(KEYS)) {
  const value = (process.env[spec.env] ?? "").trim();
  if (!value) {
    if (spec.required) fail(`${spec.env} is not set`);
    continue;
  }
  out[key] = spec.kind === "name" ? value : spec.kind === "url" ? checkUrl(spec.env, value) : orFail(() => publishableKey(spec.env, value));
}
const sites = orFail(() => countrySites(process.env.VITE_COUNTRY_SITES));
if (sites.length) out.sites = sites;

const body =
  "// Generated at deploy by scripts/write-runtime-config.mjs. Public values only.\n" +
  `window.__FICIUM_CONFIG__ = Object.freeze(${JSON.stringify(out, null, 2)});\n`;
writeFileSync(join(dist, "config.js"), body);
console.log(`write-runtime-config: wrote ${Object.keys(out).join(", ")} to ${join(dist, "config.js")}`);
