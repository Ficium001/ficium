import { describe, expect, it } from "vitest";
import { mergeSettings, SETTING_DEFAULTS } from "./appSettings.js";

describe("app settings", () => {
  it("falls back to the previous hardcoded values when nothing can be read", () => {
    expect(mergeSettings(null)).toEqual(SETTING_DEFAULTS);
    expect(mergeSettings("nope")).toEqual(SETTING_DEFAULTS);
  });
  it("takes well-typed values and ignores wrong types or unknown keys", () => {
    const m = mergeSettings({
      "kyc.review_risk_score": 25, "app.fia_enabled": false,
      "security.app_idle_lock_minutes": "5", "kyc.scan_limit_anon_per_hour": Number.NaN, "evil.key": 1,
    });
    expect(m["kyc.review_risk_score"]).toBe(25);
    expect(m["app.fia_enabled"]).toBe(false);
    expect(m["security.app_idle_lock_minutes"]).toBe(15);   // a string is ignored
    expect(m["kyc.scan_limit_anon_per_hour"]).toBe(10);     // NaN is ignored
    expect((m as Record<string, unknown>)["evil.key"]).toBeUndefined();
  });
});
