/**
 * The currency a client asks in. Limits are set in rupees; in another currency they are shown at the day's rate, which
 * comes with the catalogue (public.product_catalog, "fx"). The database works out the rate and the limits again.
 */
import type { CatalogProduct } from "../catalog/types";
import { withContribution, type Split } from "./financingSplit";

const HOME = "MUR";
/** The currency of the client's country, chosen for them at the start. */
const CURRENCY_OF: Record<string, string> = { Mauritius: "MUR", MU: "MUR" };
export const homeCurrency = (country?: string | null): string => CURRENCY_OF[country ?? ""] ?? HOME;

/** Rupees for one unit, by currency. */
export type Rates = Record<string, number>;
type Limits = Pick<CatalogProduct, "minAmount" | "maxAmount" | "defaultAmount">;

/** What this product can be asked in today: what the admin site allows, where we have a rate. */
export function currenciesFor(p: Pick<CatalogProduct, "currencies" | "questions">, fx: Rates = {}): string[] {
  const asks = p.questions.some((q) => q.type === "amount" || q.type === "financing");
  const can = asks ? (p.currencies ?? []).filter((c) => c === HOME || (fx[c] ?? 0) > 0) : [];
  return can.length ? can : [HOME];
}

/** Of those, what somebody paid in this currency can choose. Rupees when the product doesn't take it, or it has no rate today. */
export function currenciesPaidIn(p: Pick<CatalogProduct, "currencies" | "questions" | "currencyRule">, fx: Rates | undefined, paidIn: string): string[] {
  const all = currenciesFor(p, fx);
  if ((p.currencyRule ?? "any") === "any") return all;
  if (!all.includes(paidIn)) return [HOME];
  return p.currencyRule === "pay" ? [paidIn] : all.filter((c) => c === HOME || c === paidIn);
}

/** What a client can say they are paid in: rupees, and what we have a rate for. `now` stays even without one. */
export const payCurrencies = (fx: Rates = {}, now = HOME): string[] =>
  [...new Set([HOME, ...["USD", "EUR", "GBP", "ZAR"].filter((c) => (fx[c] ?? 0) > 0), now])];

/** What to know about a loan that is not in the currency of the pay. Null when it is. */
export const exchangeNote = (p: Pick<CatalogProduct, "currencyNote">, currency: string, paidIn: string): string | null =>
  currency === paidIn ? null : p.currencyNote
    ?? `You are paid in ${paidIn} and would repay in ${currency}. If the exchange rate moves, your repayments can take more of your pay.`;

/** The one chosen, if it can still be used; else the client's own; else the first. */
export const currencyOf = (chosen: string | undefined, can: string[], own: string): string =>
  chosen && can.includes(chosen) ? chosen : can.includes(own) ? own : can[0];

const two = (n: number, round: (x: number) => number) => {
  if (n <= 0) return 0;
  const unit = 10 ** Math.max(Math.floor(Math.log10(n)) - 1, 0);
  return round(n / unit) * unit;
};

export const rateOf = (currency: string, fx: Rates = {}): number => (currency === HOME ? 1 : fx[currency] ?? 1);

/** The product's limits in this currency, in round figures that stay inside the rupee ones. */
export function limitsIn(p: Limits, currency: string, fx?: Rates): Limits {
  const rate = rateOf(currency, fx);
  if (rate === 1) return { minAmount: p.minAmount, maxAmount: p.maxAmount, defaultAmount: p.defaultAmount };
  return { minAmount: two(p.minAmount / rate, Math.ceil), maxAmount: two(p.maxAmount / rate, Math.floor), defaultAmount: two(p.defaultAmount / rate, Math.round) };
}

/** About the same money in another currency, inside its limits. */
export function moved(amount: number, from: string, to: string, p: Limits, fx?: Rates): number {
  const l = limitsIn(p, to, fx);
  return Math.min(l.maxAmount, Math.max(l.minAmount, two((amount * rateOf(from, fx)) / rateOf(to, fx), Math.round)));
}

/** The same for a price. The client puts in the same share of it, unless the most a bank finances says otherwise. */
export function movedSplit(s: Split, from: string, to: string, p: Limits, fx?: Rates): Split {
  const l = limitsIn(p, to, fx), cost = two((s.cost * rateOf(from, fx)) / rateOf(to, fx), Math.round);
  return withContribution(s.cost > 0 ? (cost * s.contribution) / s.cost : 0, { cost, financing: cost, contribution: 0 }, { minFinancing: l.minAmount, maxFinancing: l.maxAmount });
}

/** The catalogue's wording names rupees: "Amount in MUR". */
export const inCurrency = (text: string, currency: string): string => text.replace(/\bMUR\b/g, currency);
