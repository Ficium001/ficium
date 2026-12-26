import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPECTED_MIGRATIONS } from "../_lib/expected-migrations";

const SETTINGS = ["ANTHROPIC_API_KEY", "APP_SERVICE_SECRET", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "CRON_SECRET", "PUBLIC_APP_URL", "RESEND_API_KEY"];

async function ask(applied: readonly string[] = EXPECTED_MIGRATIONS, ping = 200) {
  vi.resetModules(); // it remembers its last answer for a minute
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    new Response(JSON.stringify(url.endsWith("app_settings") ? {} : applied), { status: url.endsWith("app_settings") ? ping : 200 })));
  const res = { code: 0, body: {} as any, status(c: number) { this.code = c; return this; }, json(b: unknown) { this.body = b; return this; } };
  await (await import("../keepalive")).default({}, res);
  return res;
}

describe("/api/keepalive", () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SUPABASE_URL", "https://db.example");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "svc");
    for (const s of SETTINGS) vi.stubEnv(s, "x");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); log.mockRestore(); });

  it("says all is well", async () => {
    expect(await ask()).toMatchObject({ code: 200, body: { ok: true } });
    expect(log).not.toHaveBeenCalled();
  });

  it("finds a setting nobody filled in, and names it in the log only", async () => {
    vi.stubEnv("APP_SERVICE_SECRET", "");
    vi.stubEnv("PUBLIC_APP_URL", "");
    const r = await ask();
    expect(r).toMatchObject({ code: 503, body: { ok: false, code: "SETTINGS_MISSING" } });
    expect(JSON.stringify(r.body)).not.toMatch(/SECRET|URL/);
    expect(log).toHaveBeenCalledWith("ALERT settings missing:", "APP_SERVICE_SECRET, PUBLIC_APP_URL");
  });

  it("finds a migration that was not applied, and a database that does not answer", async () => {
    expect(await ask(EXPECTED_MIGRATIONS.slice(0, -1))).toMatchObject({ code: 503, body: { code: "SCHEMA_DRIFT" } });
    expect(await ask(EXPECTED_MIGRATIONS, 500)).toMatchObject({ code: 502, body: { code: "PING_FAILED" } });
  });
});
