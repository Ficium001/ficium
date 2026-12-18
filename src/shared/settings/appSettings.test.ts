import { describe, expect, it } from "vitest";
import { APP_SETTING_DEFAULTS, mergeAppSettings, tooBig } from "./appSettings";
import { applyLockSettings, LOCK_POLICY } from "@/shared/platform/lockPolicy";

describe("app settings on the device", () => {
  it("keeps the old values when nothing arrives", () => {
    expect(mergeAppSettings(undefined)).toEqual(APP_SETTING_DEFAULTS);
  });
  it("takes well-typed values only", () => {
    const s = mergeAppSettings({
      "app.fia_enabled": false, "security.password_min_length": "4",
      "kyc.countries": ["Mauritius", "India"], "app.fia_free_messages": 5,
    });
    expect(s["app.fia_enabled"]).toBe(false);
    expect(s["security.password_min_length"]).toBe(10);
    expect(s["kyc.countries"]).toEqual(["Mauritius", "India"]);
    expect(s["app.fia_free_messages"]).toBe(5);
  });
  it("ignores an empty or malformed country list", () => {
    expect(mergeAppSettings({ "kyc.countries": [] })["kyc.countries"]).toEqual(APP_SETTING_DEFAULTS["kyc.countries"]);
    expect(mergeAppSettings({ "kyc.countries": ["ok", 3] })["kyc.countries"]).toEqual(APP_SETTING_DEFAULTS["kyc.countries"]);
  });
});

describe("app lock timers from settings", () => {
  it("applies values inside the bounds and ignores the rest", () => {
    applyLockSettings(5, 30);
    expect(LOCK_POLICY.idleTimeoutMs).toBe(5 * 60_000);
    expect(LOCK_POLICY.backgroundGraceMs).toBe(30_000);
    applyLockSettings(0, -1);          // would switch the lock off: ignored
    applyLockSettings(9999, 99999);
    expect(LOCK_POLICY.idleTimeoutMs).toBe(5 * 60_000);
    expect(LOCK_POLICY.backgroundGraceMs).toBe(30_000);
    applyLockSettings(15, 60);         // restore for other tests
  });
});

describe("upload limits", () => {
  it("says the limit only when a file is over it", () => {
    expect(tooBig({ size: 5 * 1024 * 1024 }, 5)).toBeNull();
    expect(tooBig({ size: 5 * 1024 * 1024 + 1 }, 5)).toBe("Files must be 5 MB or less.");
  });
});
