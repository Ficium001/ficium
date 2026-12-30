/** How long the client asks for: a slider sets "__term"; a deposit asks it as a list of answers ("36 months"). */
import type { CatalogProduct } from "../catalog/types";

export const TERM_KEY = "term_preference";

/** "18 months" is 18, "5 years" is 60. Null for words such as "Flexible". */
export function monthsIn(answer: string | undefined): number | null {
  const m = /^(\d+) (month|year)s?$/i.exec((answer ?? "").trim());
  return m ? Number(m[1]) * (m[2].toLowerCase() === "year" ? 12 : 1) : null;
}

/** Months sent to the bank. The answer wins over "__term", which the quiz fills in with the usual length. Without a set time, that one; the bank also reads the answer itself. */
export const askedTerm = (p: Pick<CatalogProduct, "defaultTerm">, answers: Record<string, string>): number =>
  monthsIn(answers[TERM_KEY]) ?? (Number(answers["__term"]) || p.defaultTerm);

/** Months between interest payments. "At maturity" has none: it fits any length. */
const INTEREST_EVERY: Record<string, number> = { Monthly: 1, Quarterly: 3, "Half-yearly": 6, Yearly: 12 };

/** Answers that make sense: inside the product's limits, which the database checks too, and long enough for one interest payment. */
export function termsOffered(p: Pick<CatalogProduct, "minTerm" | "maxTerm">, options: string[], answers: Record<string, string>): string[] {
  const least = Math.max(p.minTerm, INTEREST_EVERY[answers["interest_payment"]] ?? 0);
  return options.filter((o) => { const n = monthsIn(o); return n === null || (n >= least && n <= p.maxTerm); });
}
