import { describe, expect, it } from "vitest";
import { home, type Home } from "@/shared/settings/home";
import { formatMobile, isMobile, toE164 } from "./phone";

const KE: Home = { ...home(), country: "KE", name: "Kenya", dialCode: "254", mobileLengths: [9], mobileStarts: ["7", "1"], mobileExample: "7XX XXX XXX" };

describe("mobile numbers", () => {
  it("Mauritius: 8 digits starting with 5, with or without the country code", () => {
    for (const v of ["57123456", "5712 3456", "+230 5712 3456", "002305712-3456"]) expect(toE164(v)).toBe("+23057123456");
  });

  it("refuses landlines, short numbers and other countries", () => {
    for (const v of ["2123456", "4123456", "5712345", "571234567", "+33612345678", "+25457123456", ""]) {
      expect(isMobile(v)).toBe(false);
      expect(toE164(v)).toBeNull();
    }
  });

  it("Kenya: its own length, start and code, and the 0 people dial at home", () => {
    for (const v of ["712345678", "0712 345 678", "+254 712 345 678", "00254712345678"]) expect(toE164(v, KE)).toBe("+254712345678");
    expect(isMobile("57123456", KE)).toBe(false);
    expect(isMobile("512345678", KE)).toBe(false);
  });

  it("spaces it like the country's example, and stops at its length", () => {
    expect(formatMobile("571")).toBe("571");
    expect(formatMobile("57123456789")).toBe("5712 3456");
    expect(formatMobile("0712345678", KE)).toBe("712 345 678");
    expect(formatMobile("7123", KE)).toBe("712 3");
    expect(formatMobile("71234567", { ...KE, mobileExample: "" })).toBe("71234567");
  });
});
