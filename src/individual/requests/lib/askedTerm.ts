/** How long the client asks for: a slider sets "__term"; a deposit asks it as a list of answers ("9 months", "3 years"). */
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

/** Answers inside the product's limits: the database refuses the rest once the client posts. */
export const termsOffered = (p: Pick<CatalogProduct, "minTerm" | "maxTerm">, options: string[]): string[] =>
  options.filter((o) => { const n = monthsIn(o); return n === null || (n >= p.minTerm && n <= p.maxTerm); });
