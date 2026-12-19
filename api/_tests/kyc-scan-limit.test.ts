import { beforeEach, describe, expect, it, vi } from "vitest";

// The NIC scan rate limit is checked and recorded in one DB call, and fails
// closed: if the limit can't be checked, no scan runs and nothing is stored.

let take: { ok: boolean; data?: unknown } = { ok: true, data: true };
const rpcs: { fn: string; args: any }[] = [];
const detect = vi.fn(async () => "");

vi.mock("../_lib/appSettings.js", async (orig) => {
  const real: any = await orig();
  return { ...real, appSettings: async () => ({ ...real.SETTING_DEFAULTS }), setting: async (k: string) => real.SETTING_DEFAULTS[k] };
});
vi.mock("../_kyc/db.js", () => ({
  supabaseRpc: vi.fn(async (fn: string, args: any) => { rpcs.push({ fn, args }); return take; }),
}));
vi.mock("../_kyc/aws.js", () => ({ detectText: () => detect() }));
vi.mock("../_kyc/claudeVision.js", () => ({ extractIdFields: vi.fn(async () => null) }));
vi.mock("../_kyc/signupId.js", () => ({ stageSignupScan: vi.fn(async () => null) }));
vi.mock("../_lib/auth.js", () => ({ requireUser: vi.fn(async () => { throw new Error("anon"); }) }));
vi.mock("../_lib/env.js", () => ({ Env: { awsAccessKeyId: () => "AKIA", anthropicApiKey: () => "" } }));

const res = () => {
  const r: any = { code: 0, body: null };
  r.status = (c: number) => { r.code = c; return r; };
  r.json = (b: unknown) => { r.body = b; return r; };
  r.setHeader = () => r;
  return r;
};
const req = () => ({ method: "POST", headers: { "x-forwarded-for": "203.0.113.9" }, body: { idB64: "aGVsbG8=" } });

describe("NIC scan rate limit", () => {
  beforeEach(() => { rpcs.length = 0; detect.mockClear(); });

  it("records the attempt through kyc_scan_take, keyed by hashed IP before sign-in", async () => {
    take = { ok: true, data: true };
    const { scanHandler } = await import("../_kyc/scan");
    await scanHandler(req(), res());
    expect(rpcs[0]!.fn).toBe("kyc_scan_take");
    expect(rpcs[0]!.args).toMatchObject({ p_client: null, p_limit: 10 });
    expect(rpcs[0]!.args.p_ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rpcs[0]!.args.p_ip_hash).not.toContain("203.0.113.9");
  });

  it("refuses over the limit without scanning", async () => {
    take = { ok: true, data: false };
    const { scanHandler } = await import("../_kyc/scan");
    const r = res(); await scanHandler(req(), r);
    expect(r.code).toBe(429); expect(detect).not.toHaveBeenCalled();
  });

  it("fails closed when the limit can't be checked", async () => {
    take = { ok: false };
    const { scanHandler } = await import("../_kyc/scan");
    const r = res(); await scanHandler(req(), r);
    expect(r.code).toBe(503); expect(detect).not.toHaveBeenCalled();
  });
});
