import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOG } from "../catalog/defaults";
import { payCheck, type Income } from "./income";

const product = (code: string) => DEFAULT_CATALOG.products.find((p) => p.code === code)!;
const earns = (income: number | null, repays: number[] = []): Income => ({ work: "employed", income, years: 3, income_currency: "MUR", income_amount: income, confirmed_at: null, current: true,
  loans: repays.map((monthly_repayment) => ({ loan_type: "personal", bank_name: "Blue Bay Bank", outstanding_amount: 90_000, monthly_repayment, remaining_months: 18 })) });

describe("a loan against the client's pay", () => {
  it("adds what they repay now, at the product's own example rate and limit", () => {
    // 2,000,000 over 20 years at 6.15% is 14,502 a month. With 4,000 now that is 18,502 of 52,000.
    expect(payCheck(product("mortgage"), 2_000_000, 240, earns(52_000, [2_500, 1_500]))).toEqual({ monthly: 14_502, percent: 36, limit: 50, fits: true });
    // No rate set: 9%. 800,000 over 5 years is 16,607 a month.
    expect(payCheck(product("leasing"), 800_000, 60, earns(52_000))).toEqual({ monthly: 16_607, percent: 32, limit: 40, fits: true });
    expect(payCheck(product("leasing"), 800_000, 60, earns(52_000, [5_000]))).toMatchObject({ percent: 42, fits: false });
  });

  it("fits up to the limit itself, as the client reads it", () => {
    expect(payCheck(product("leasing"), 800_000, 60, earns(41_518))).toMatchObject({ percent: 40, fits: true });
    expect(payCheck(product("leasing"), 800_000, 60, earns(40_500))).toMatchObject({ percent: 41, fits: false });
  });

  it("says nothing when it can't: no pay, or a product that isn't held against it", () => {
    expect(payCheck(product("leasing"), 800_000, 60, earns(null))).toBeNull();
    expect(payCheck(product("leasing"), 800_000, 60, undefined)).toBeNull();
    for (const code of ["fixed_deposit", "equities", "credit_card", "business_loan"]) expect(payCheck(product(code), 800_000, 60, earns(52_000)), code).toBeNull();
  });
});
