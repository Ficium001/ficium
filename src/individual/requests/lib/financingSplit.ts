/**
 * @module requests/lib/financingSplit
 * Price = financing + own contribution, kept balanced whichever one the
 * borrower changes. Pure, so the screen and the tests share it.
 */

export type Limits = { minFinancing: number; maxFinancing: number };
export type Split = { cost: number; financing: number; contribution: number };

const whole = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

/** Never finance more than the price or the product's maximum; the rest is the borrower's. */
function settle(cost: number, financing: number, l: Limits): Split {
  const f = Math.min(whole(financing), cost, l.maxFinancing);
  return { cost, financing: f, contribution: cost - f };
}

/** A new price keeps what the borrower said they'd put in, when it still fits. */
export function withCost(cost: number, prev: Split | null, l: Limits): Split {
  const c = whole(cost);
  const own = prev ? Math.min(prev.contribution, c) : 0;
  return settle(c, c - own, l);
}

export function withFinancing(financing: number, s: Split, l: Limits): Split {
  return settle(s.cost, financing, l);
}

export function withContribution(contribution: number, s: Split, l: Limits): Split {
  return settle(s.cost, s.cost - Math.min(whole(contribution), s.cost), l);
}

/** The share of the price being financed, in whole percent. */
export function financedPct(s: Split): number {
  return s.cost > 0 ? Math.round((s.financing / s.cost) * 100) : 0;
}

/** Why the split can't be posted yet, or null. */
export function splitProblem(s: Split | null, l: Limits, fmt: (n: number) => string): string | null {
  if (!s || s.cost <= 0) return "Enter the price first.";
  if (s.financing + s.contribution !== s.cost) return "Financing and your contribution must add up to the price.";
  if (s.financing < l.minFinancing) return `Providers finance at least ${fmt(l.minFinancing)} for this.`;
  return null;
}

/** Digits only, so "1,250,000" and "1 250 000" both read as 1250000. */
export function parseMoney(text: string): number {
  const digits = text.replace(/[^\d]/g, "");
  return digits ? Number(digits.slice(0, 13)) : 0;
}
