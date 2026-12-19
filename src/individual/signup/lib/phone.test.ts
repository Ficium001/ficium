import { describe, it, expect } from "vitest";
import { isMauritianMobile, toE164Mauritius, formatMauritianMobile } from "./phone";

describe("Mauritian mobile", () => {
  it("accepts 8 digits starting with 5, with or without the country code", () => {
    for (const v of ["57123456", "5712 3456", "+230 5712 3456", "002305712-3456"]) {
      expect(isMauritianMobile(v)).toBe(true);
      expect(toE164Mauritius(v)).toBe("+23057123456");
    }
  });

  it("rejects landlines, short numbers and other countries", () => {
    for (const v of ["2123456", "4123456", "5712345", "571234567", "+33612345678", ""]) {
      expect(isMauritianMobile(v)).toBe(false);
      expect(toE164Mauritius(v)).toBeNull();
    }
  });

  it("formats as 5XXX XXXX and caps at 8 digits", () => {
    expect(formatMauritianMobile("571")).toBe("571");
    expect(formatMauritianMobile("57123456789")).toBe("5712 3456");
  });
});
