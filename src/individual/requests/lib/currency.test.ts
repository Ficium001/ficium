import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOG } from "../catalog/defaults";
import { currenciesFor, currencyOf, homeCurrency, limitsIn, moved } from "./currency";

const product = (code: string) => DEFAULT_CATALOG.products.find((p) => p.code === code)!;
const fx = { USD: 46.5, EUR: 54, GBP: 61.5 };

describe("the currency of a request", () => {
  it("savings and investments offer what the admin site allows, loans rupees only", () => {
    for (const c of ["fixed_deposit", "savings_plan", "equities", "unit_trust", "government_bonds", "offshore_investment", "investment_account"])
      expect(currenciesFor(product(c), fx), c).toEqual(["MUR", "USD", "EUR", "GBP"]);
    for (const c of ["mortgage", "personal_loan", "leasing", "credit_card"]) expect(currenciesFor(product(c), fx), c).toEqual(["MUR"]);
  });
  it("leaves out a currency without a rate, and is never empty", () => {
    expect(currenciesFor(product("fixed_deposit"), { USD: 46.5 })).toEqual(["MUR", "USD"]);
    expect(currenciesFor(product("fixed_deposit"))).toEqual(["MUR"]);
    expect(currenciesFor({ ...product("fixed_deposit"), currencies: ["USD"] })).toEqual(["MUR"]);
  });
  it("a price split counts in rupees, whatever is set", () => {
    expect(currenciesFor({ ...product("leasing"), currencies: ["MUR", "USD"] }, fx)).toEqual(["MUR"]);
  });
  it("starts on the client's own, else the first, and drops one that is gone", () => {
    expect(homeCurrency("Mauritius")).toBe("MUR");
    expect(currencyOf(undefined, ["USD", "MUR"], "MUR")).toBe("MUR");
    expect(currencyOf(undefined, ["USD", "EUR"], "MUR")).toBe("USD");
    expect(currencyOf("GBP", ["MUR", "USD"], "MUR")).toBe("MUR");
  });
  it("limits in another currency stay inside the rupee ones, for every product", () => {
    for (const p of DEFAULT_CATALOG.products.filter((x) => x.currencies)) for (const c of ["USD", "EUR", "GBP"] as const) {
      const l = limitsIn(p, c, fx);
      expect(l.minAmount * fx[c], `${p.code} ${c}`).toBeGreaterThanOrEqual(p.minAmount);
      expect(l.maxAmount * fx[c], `${p.code} ${c}`).toBeLessThanOrEqual(p.maxAmount);
      expect(l.defaultAmount).toBeGreaterThanOrEqual(l.minAmount);
      expect(l.defaultAmount).toBeLessThanOrEqual(l.maxAmount);
    }
  });
  it("changing currency keeps about the same money", () => {
    expect(moved(465_000, "MUR", "USD", product("fixed_deposit"), fx)).toBe(10_000);
    expect(moved(10_000, "USD", "MUR", product("fixed_deposit"), fx)).toBe(470_000);
  });
});
