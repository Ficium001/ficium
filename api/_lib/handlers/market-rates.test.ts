import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../db.js", () => ({ getServiceDb: () => ({ rpc }) }));
import { handle, read } from "./market-rates.js";

const now = Date.parse("2027-01-02T08:00:00Z"), at = Date.parse("2027-01-02T00:00:01Z") / 1000;
const many = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`A${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`, i + 1]));
const good = { result: "success", base_code: "USD", time_last_update_unix: at, rates: { USD: 1, KES: 129.1, MUR: 46.7, ...many } };
const answer = () => { const r: any = { code: 0, body: null, status(c: number) { r.code = c; return r; }, json(b: unknown) { r.body = b; return r; } }; return r; };
const source = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ["Date"] }); rpc.mockReset().mockResolvedValue({ data: [], error: null });
  source.mockReset(); vi.stubGlobal("fetch", source); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("market rates", () => {
  it("keeps only what is a rate", () => {
    const r = read({ ...good, rates: { ...good.rates, XXX: 0, YYY: -1, ZZZ: "5", kes: 3, NAN: Number.NaN } });
    expect(r).toMatchObject({ at: "2027-01-02T00:00:01.000Z", rates: { KES: 129.1 } });
    for (const k of ["XXX", "YYY", "ZZZ", "kes", "NAN"]) expect((r as { rates: object }).rates).not.toHaveProperty(k);
  });
  it("refuses another base, old rates, rates from the future and a short list", () => {
    expect(read({ ...good, base_code: "EUR" })).toMatch(/one dollar/);
    expect(read({ ...good, result: "error" })).toMatch(/one dollar/);
    expect(read({ ...good, time_last_update_unix: at - 6 * 86_400 })).toMatch(/today/);
    expect(read({ ...good, time_last_update_unix: at + 2 * 86_400 })).toMatch(/today/);
    expect(read({ ...good, time_last_update_unix: undefined })).toMatch(/today/);
    expect(read({ ...good, rates: { USD: 1, KES: 129 } })).toMatch(/few/);
    expect(read({ ...good, rates: { ...good.rates, USD: 2 } })).toMatch(/few/);
  });
  it("saves the day's rates, and says which are in doubt", async () => {
    source.mockResolvedValue(Response.json(good)); rpc.mockResolvedValue({ data: ["KES"], error: null });
    const r = answer(); await handle({}, r);
    expect(rpc).toHaveBeenCalledWith("save_market_rates", { p_rates: good.rates, p_quoted_at: "2027-01-02T00:00:01.000Z" });
    expect(r).toMatchObject({ code: 200, body: { ok: true, currencies: 123, doubted: ["KES"] } });
  });
  it("saves nothing when the source is down or answers something else", async () => {
    for (const f of [() => Promise.reject(new Error("down")), () => Promise.resolve(new Response("", { status: 429 })), () => Promise.resolve(new Response("<html>")), () => Promise.resolve(Response.json(null))]) {
      source.mockImplementationOnce(f); const r = answer(); await handle({}, r); expect(r.code).toBe(502);
    }
    expect(rpc).not.toHaveBeenCalled();
  });
});
