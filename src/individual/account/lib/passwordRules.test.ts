import { describe, expect, it } from "vitest";
import { checkNewPassword } from "./passwordRules";

const ok = "river stone lamp 42";
describe("new password rules", () => {
  it("accepts a good new password", () => {
    expect(checkNewPassword("old-password-1", ok, ok, "kishan.jeebun@ficium.net")).toBeNull();
  });
  it("needs the current password", () => {
    expect(checkNewPassword("", ok, ok, "a@b.c")).toMatch(/current/i);
  });
  it("refuses short, unchanged, mismatched or guessable passwords", () => {
    expect(checkNewPassword("x", "short", "short", "a@b.c")).toMatch(/10 characters/);
    expect(checkNewPassword(ok, ok, ok, "a@b.c")).toMatch(/different/);
    expect(checkNewPassword("x", ok, ok + "!", "a@b.c")).toMatch(/match/);
    expect(checkNewPassword("x", "aaaaaaaaaaaa", "aaaaaaaaaaaa", "a@b.c")).toMatch(/easy/);
    expect(checkNewPassword("x", "Password123!", "Password123!", "a@b.c")).toMatch(/easy/);
  });
  it("refuses a password containing the email name", () => {
    expect(checkNewPassword("x", "kishan.jeebun2026", "kishan.jeebun2026", "kishan.jeebun@ficium.net")).toMatch(/email/);
  });
});
