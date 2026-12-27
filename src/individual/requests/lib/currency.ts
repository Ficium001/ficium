/**
 * The currency a client asks in. Limits are set in rupees; in another currency they are shown at the day's rate, which
 * comes with the catalogue (public.product_catalog, "fx"). The database works out the rate and the limits again.
 */
import type { CatalogProduct } from "../catalog/types";

const HOME = "MUR";
/** The currency of the client's country, chosen for them at the start. */
const CURRENCY_OF: Record<string, string> = { Mauritius: "MUR", MU: "MUR" };
export const homeCurrency = (country?: string | null): string => CURRENCY_OF[country ?? ""] ?? HOME;

/** Rupees for one unit, by currency. */
export type Rates = Record<string, number>;
type Limits = Pick<CatalogProduct, "minAmount" | "maxAmount" | "defaultAmount">;

/** What this product can be asked in today: what the admin site allows, where we have a rate. A price split is in rupees only. */
export function currenciesFor(p: Pick<CatalogProduct, "currencies" | "questions">, fx: Rates = {}): string[] {
  const only = !p.questions.some((q) => q.type === "amount") || p.questions.some((q) => q.type === "financing");
  const can = only ? [] : (p.currencies ?? []).filter((c) => c === HOME || (fx[c] ?? 0) > 0);
  return can.length ? can : [HOME];
}

/** The one chosen, if it can still be used; else the client's own; else the first. */
export const currencyOf = (chosen: string | undefined, can: string[], home: string): string =>
  chosen && can.includes(chosen) ? chosen : can.includes(home) ? home : can[0];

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

/** The catalogue's wording names rupees: "Amount in MUR". */
export const inCurrency = (text: string, currency: string): string => text.replace(/\bMUR\b/g, currency);
