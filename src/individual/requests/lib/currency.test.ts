import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOG } from "../catalog/defaults";
import { home, setHome } from "@/shared/settings/home";
import { currenciesFor, currenciesPaidIn, currencyOf, exchangeNote, inCurrency, limitsIn, moved, movedSplit, payCurrencies } from "./currency";

const product = (code: string) => DEFAULT_CATALOG.products.find((p) => p.code === code)!;
const fx = { USD: 46.5, EUR: 54, GBP: 61.5 };

describe("the currency of a request", () => {
  it("cards and overdrafts are in rupees only; the rest is what the admin site allows", () => {
    for (const p of DEFAULT_CATALOG.products)
      expect(currenciesFor(p, fx), p.code).toEqual(["credit_card", "overdraft"].includes(p.code) ? ["MUR"] : ["MUR", "USD", "EUR", "GBP"]);
  });
  it("a loan follows the pay; savings are in any", () => {
    for (const c of ["mortgage", "personal_loan", "leasing", "sme_loan"]) {
      expect(currenciesPaidIn(product(c), fx, "MUR"), c).toEqual(["MUR"]);
      expect(currenciesPaidIn(product(c), fx, "EUR"), c).toEqual(["EUR"]);
      expect(currenciesPaidIn(product(c), fx, "ZAR"), `${c}: not taken`).toEqual(["MUR"]);
      expect(currenciesPaidIn(product(c), { USD: 46.5 }, "EUR"), `${c}: no rate today`).toEqual(["MUR"]);
    }
    expect(currenciesPaidIn(product("fixed_deposit"), fx, "MUR")).toEqual(["MUR", "USD", "EUR", "GBP"]);
  });
  it("unless the admin site says otherwise", () => {
    expect(currenciesPaidIn({ ...product("mortgage"), currencyRule: "pay_or_mur" }, fx, "EUR")).toEqual(["MUR", "EUR"]);
    expect(currenciesPaidIn({ ...product("mortgage"), currencyRule: "any" }, fx, "MUR")).toEqual(["MUR", "USD", "EUR", "GBP"]);
  });
  it("says what the exchange rate can do, in the admin's words when there are some", () => {
    expect(exchangeNote({}, "EUR", "EUR")).toBeNull();
    expect(exchangeNote({}, "MUR", "EUR")).toMatch(/paid in EUR and would repay in MUR/);
    expect(exchangeNote({ currencyNote: "Ask the bank." }, "MUR", "EUR")).toBe("Ask the bank.");
  });
  it("pay can be in rupees and in what we have a rate for", () => {
    expect(payCurrencies()).toEqual(["MUR"]);
    expect(payCurrencies(fx)).toEqual(["MUR", "USD", "EUR", "GBP"]);
    expect(payCurrencies({}, "EUR")).toEqual(["MUR", "EUR"]);
  });
  it("a price, a loan and a deposit still add up in another currency, inside the limits", () => {
    const s = movedSplit({ cost: 6_780_000, financing: 5_000_000, contribution: 1_780_000 }, "MUR", "EUR", product("mortgage"), fx);
    expect(s).toEqual({ cost: 130_000, financing: 95_870, contribution: 34_130 });
    const top = movedSplit({ cost: 40_000_000, financing: 20_000_000, contribution: 20_000_000 }, "MUR", "USD", product("mortgage"), fx);
    expect(top.financing * fx.USD).toBeLessThanOrEqual(product("mortgage").maxAmount);
    expect(top.financing + top.contribution).toBe(top.cost);
  });
  it("leaves out a currency without a rate, and is never empty", () => {
    expect(currenciesFor(product("fixed_deposit"), { USD: 46.5 })).toEqual(["MUR", "USD"]);
    expect(currenciesFor(product("fixed_deposit"))).toEqual(["MUR"]);
    expect(currenciesFor({ ...product("fixed_deposit"), currencies: ["USD"] })).toEqual(["MUR"]);
  });
  it("starts on the client's own, else the first, and drops one that is gone", () => {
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

describe("a product of another country", () => {
  it("is worded and converted from that country's money", () => {
    const mauritius = home();
    setHome({ ...mauritius, country: "KE", name: "Kenya", currency: "KES" });
    try {
      const p = { ...product("leasing"), currencies: ["KES", "USD"], minAmount: 160000, maxAmount: 8000000, defaultAmount: 800000 };
      expect(inCurrency("Amount in KES", "USD")).toBe("Amount in USD");
      expect(currenciesPaidIn(p, { USD: 129.1 }, "USD")).toEqual(["USD"]);
      expect(currenciesFor(p, {})).toEqual(["KES"]);
      expect(limitsIn(p, "USD", { USD: 129.1 })).toEqual({ minAmount: 1300, maxAmount: 61000, defaultAmount: 6200 });
    } finally { setHome(mauritius); }
    expect(inCurrency("Amount in MUR", "EUR")).toBe("Amount in EUR");
  });
});
