import { describe, expect, it } from "vitest";
import { getCachedSummary, setCachedSummary, summaryKey } from "../market.js";

const snap = { repoRate: "4.50%", usdMur: "47.06", eurMur: "51.25", gbpMur: "61.39",
               semdex: "2,244", inflation: "3.10%", usdChange: 0, semdexChange: -0.01, inflationChange: 0 };

describe("market summary cache", () => {
  it("keys on the snapshot values only", () => {
    expect(summaryKey(snap)).toBe(summaryKey({ ...snap, extra: "ignored" }));
    expect(summaryKey(snap)).not.toBe(summaryKey({ ...snap, usdMur: "47.10" }));
  });

  it("caps each value so a huge body cannot bloat the key", () => {
    expect(summaryKey({ ...snap, repoRate: "x".repeat(10_000) }).length).toBeLessThan(400);
  });

  it("returns a hit until the TTL passes", () => {
    const key = summaryKey({ ...snap, repoRate: "ttl" });
    setCachedSummary(key, "Rates are stable.", 0);
    expect(getCachedSummary(key, 14 * 60 * 1000)).toBe("Rates are stable.");
    expect(getCachedSummary(key, 15 * 60 * 1000)).toBeNull();
  });

  it("never caches an empty answer", () => {
    const key = summaryKey({ ...snap, repoRate: "empty" });
    setCachedSummary(key, "  ", 0);
    expect(getCachedSummary(key, 1)).toBeNull();
  });

  it("evicts the oldest entries beyond 50 keys", () => {
    for (let i = 0; i < 60; i++) setCachedSummary(`k${i}`, "s", 0);
    expect(getCachedSummary("k0", 1)).toBeNull();
    expect(getCachedSummary("k59", 1)).toBe("s");
  });
});
