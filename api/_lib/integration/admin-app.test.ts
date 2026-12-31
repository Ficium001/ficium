import { describe, expect, it, vi } from "vitest";
import { sign } from "@ficium/contract";
import { receiveAdminApp, type AdminAppDeps } from "./admin-app";

const KEY = "admin-sync-test-key";
const raw = (b: unknown) => Buffer.from(JSON.stringify(b));
const signed = (b: Buffer, key = KEY) => sign(b, Buffer.from(key));
const STATS = { generated_at: "2026-11-16T08:00:00Z", policy: [], versions: [{ platform: "ios", app_version: "1.0.0", active_7d: 3, active_30d: 5 }] };
const deps = (): AdminAppDeps => ({ stats: vi.fn(async () => STATS) });

describe("admin app monitoring over HTTPS", () => {
  it("returns the stats for a correctly signed request", async () => {
    const d = deps(); const b = raw({ action: "stats" });
    const r = await receiveAdminApp(b, signed(b), [KEY], d);
    expect(r.status).toBe(200);
    expect((r.body as any).stats).toEqual(STATS);
  });

  it("refuses an unknown action without reading anything", async () => {
    const d = deps(); const b = raw({ action: "set-policy", min_version: "9.0.0" });
    const r = await receiveAdminApp(b, signed(b), [KEY], d);
    expect(r.status).toBe(422);
    expect((r.body as any).error).toBe("unknown_action");
    expect(d.stats).not.toHaveBeenCalled();
  });

  it("refuses a bad or missing signature, and a body signed with another key", async () => {
    const d = deps(); const b = raw({ action: "stats" });
    expect((await receiveAdminApp(b, "", [KEY], d)).status).toBe(401);
    expect((await receiveAdminApp(b, signed(b, "another-key"), [KEY], d)).status).toBe(401);
    expect((await receiveAdminApp(raw({ action: "stats", x: 1 }), signed(b), [KEY], d)).status).toBe(401);
    expect(d.stats).not.toHaveBeenCalled();
  });

  it("is off when no verification key is configured, and refuses an oversized body", async () => {
    const d = deps(); const b = raw({ action: "stats" });
    expect((await receiveAdminApp(b, signed(b), [], d)).status).toBe(503);
    const big = raw({ action: "stats", pad: "x".repeat(400) });
    expect((await receiveAdminApp(big, signed(big), [KEY], d)).status).toBe(413);
    expect(d.stats).not.toHaveBeenCalled();
  });

  it("returns the marketplace funnel for an allowed window only", async () => {
    const funnel = { days: 30, funnel: { posted: 4 } };
    const marketplace = vi.fn(async () => funnel);
    const d: AdminAppDeps = { ...deps(), marketplace };
    const b = raw({ action: "marketplace", days: 30 });
    const r = await receiveAdminApp(b, signed(b), [KEY], d);
    expect([r.status, (r.body as any).marketplace]).toEqual([200, funnel]);
    expect(marketplace).toHaveBeenCalledWith(30);
    for (const days of [12, "30", -1, null, 10_000]) {
      const bad = raw({ action: "marketplace", days });
      expect((await receiveAdminApp(bad, signed(bad), [KEY], d)).status).toBe(422);
    }
    expect(marketplace).toHaveBeenCalledTimes(1);
  });

  it("returns how often each common question is used, and only when it can count them", async () => {
    const used = { "7b1d9f5e-0000-4000-8000-00000000000f": { opened: 9, asked: 2 } };
    const b = raw({ action: "faqs" });
    const r = await receiveAdminApp(b, signed(b), [KEY], { ...deps(), faqs: async () => used });
    expect([r.status, (r.body as any).faqs]).toEqual([200, used]);
    expect((await receiveAdminApp(b, signed(b), [KEY], deps())).status).toBe(422);
  });

  it("returns what came of each offer Ficium posted, for a period it knows", async () => {
    const totals = { posts: { "7b1d9f5e-0000-4000-8000-00000000000f": { viewed: 90, opened: 9, asked: 2 } }, days: null };
    const asked: unknown[] = [], offers = async (...a: unknown[]) => { asked.push(a); return totals; };
    const ID = "7b1d9f5e-0000-4000-8000-00000000000f";
    const send = (days: unknown, d: object = { offers }, post?: unknown) => { const b = raw({ action: "offers", days, post }); return receiveAdminApp(b, signed(b), [KEY], { ...deps(), ...d }); };
    const r = await send(0);
    expect([r.status, (r.body as any).offers]).toEqual([200, totals]);
    await send(30);
    for (const bad of [undefined, 5, "30", -1]) expect((await send(bad)).status, String(bad)).toBe(422);
    await send(7, undefined, ID);
    expect((await send(7, undefined, "x' or 1=1")).status).toBe(422);
    expect(asked).toEqual([[0, null], [30, null], [7, ID]]);
    expect((await send(30, {})).status).toBe(422);
  });
});
