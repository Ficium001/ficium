import { describe, it, expect } from "vitest";
import { MAURITIUS, toE164, localDigits, ageFrom } from "./countries";

describe("countries", () => {
  it("normalises Mauritian mobiles to E.164", () => {
    for (const v of ["57123456", "5712 3456", "+230 5712 3456", "002305712-3456"]) {
      expect(toE164(MAURITIUS, v)).toBe("+23057123456");
    }
  });
  it("refuses landlines, short numbers and other countries", () => {
    for (const v of ["2123456", "5712345", "571234567", "+33612345678", ""]) {
      expect(toE164(MAURITIUS, v)).toBeNull();
    }
  });
  it("groups as typed and caps at 8 digits", () => {
    expect(MAURITIUS.mobile.group(localDigits(MAURITIUS, "57123456789").slice(0, 8))).toBe("5712 3456");
  });
  it("works out age on and around the birthday", () => {
    const today = new Date(2026, 11, 19);
    expect(ageFrom("1996-03-14", today)).toBe(30);
    expect(ageFrom("2008-12-19", today)).toBe(18);
    expect(ageFrom("2008-12-20", today)).toBe(17);
    expect(ageFrom("not a date", today)).toBeNull();
  });
  it("hides the middle of an ID number", () => {
    expect(MAURITIUS.ids[0].mask("R1234567890142A")).toBe("R•••••••••••42A");
  });
});
