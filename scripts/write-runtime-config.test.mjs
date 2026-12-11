// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const script = new URL("./write-runtime-config.mjs", import.meta.url).pathname;
const ok = {
  VITE_SUPABASE_URL: "https://abc.supabase.co/",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_abc123",
  VITE_PORTAL_URL: "https://portal-uat.ficium.net",
};
const jwt = (role) => `x.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.y`;

function run(env) {
  const dir = mkdtempSync(join(tmpdir(), "cfg-"));
  try {
    execFileSync("node", [script, dir], { env: { PATH: process.env.PATH, ...env }, stdio: "pipe" });
    return { ok: true, out: readFileSync(join(dir, "config.js"), "utf8") };
  } catch (e) {
    return { ok: false, err: String(e.stderr) };
  }
}

describe("write-runtime-config", () => {
  it("writes only allowlisted public values, normalised to origins", () => {
    const r = run({ ...ok, SUPABASE_SERVICE_ROLE_KEY: "should-never-appear" });
    expect(r.ok).toBe(true);
    expect(r.out).toContain('"supabaseUrl": "https://abc.supabase.co"');
    expect(r.out).not.toContain("should-never-appear");
  });

  it("refuses secret and service_role keys", () => {
    expect(run({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_xyz" }).ok).toBe(false);
    expect(run({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: jwt("service_role") }).ok).toBe(false);
    expect(run({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: jwt("anon") }).ok).toBe(true);
  });

  it("refuses non-https URLs and missing required values", () => {
    expect(run({ ...ok, VITE_PORTAL_URL: "http://portal.ficium.net" }).ok).toBe(false);
    expect(run({ ...ok, VITE_SUPABASE_URL: "" }).ok).toBe(false);
  });
});
