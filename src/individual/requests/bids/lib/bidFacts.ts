/**
 * @module requests/bids/lib/bidFacts
 * What the app says about banks' offers: facts, never a recommendation. The client chooses.
 *
 *   - No "best" offer and no ranking number, anywhere.
 *   - Offers show in the order they arrived until the client picks a sort.
 *   - A row may mark its own lowest (loans) or highest (deposits) figure. That is arithmetic, and
 *     it is left out when the offers aren't like for like.
 *   - Investments are never sorted or marked: a quoted return isn't a promise.
 *
 * The side-by-side view, the cards and the dashboard all read from here, so they can't disagree.
 * The sums themselves (repayment, fees, APR) are in ../../lib/bidCost.
 */
import { counterReason, type Bid, type ProductType } from "@/individual/requests/api/requests";
import { bidCost, comparableApr } from "@/individual/requests/lib/bidCost";
import { formatAmount, formatRate } from "@/shared/lib/format";
import { locale } from "@/shared/settings/home";

/** What the rate means to the client: something they pay, something they earn, or only a quote. */
export type BidKind = "loan" | "credit_line" | "deposit" | "savings" | "investment" | "other";

const KIND: Record<ProductType, BidKind> = {
  personal_loan: "loan", sme_loan: "loan", business_loan: "loan", mortgage: "loan", leasing: "loan",
  credit_card: "credit_line", overdraft: "credit_line",
  fixed_deposit: "deposit",
  savings_account: "savings", savings_plan: "savings",
  investment_account: "investment", equities: "investment", unit_trust: "investment",
  government_bonds: "investment", offshore_investment: "investment", mixed_portfolio: "investment",
  business_account: "other",
};

/** An unknown product is "other": shown as given, never sorted or marked. */
export const bidKind = (productType: string): BidKind => KIND[productType as ProductType] ?? "other";

const RATE_LABEL: Record<BidKind, string> = {
  loan: "Interest rate", credit_line: "Interest rate",
  deposit: "Interest rate you earn", savings: "Interest rate you earn",
  investment: "Return quoted", other: "Rate",
};

type Flag = "Lowest" | "Highest";
/** Which end of a figure costs the client less or pays them more. null: not ours to say. */
const FAVOURS: Record<BidKind, Flag | null> = {
  loan: "Lowest", credit_line: "Lowest", deposit: "Highest", savings: "Highest", investment: null, other: null,
};

// ── Figures ───────────────────────────────────────────────────

interface BidFigures {
  /** Yearly interest rate, decimal fraction. Borrowing: after guaranteed discounts. */
  rate: number;
  /** Loans: yearly cost with the bank's fees counted. null when it didn't give them. */
  apr: number | null;
  /** Loans: monthly fees included. */
  monthly: number | null;
  /** Loans: interest and fees over the term, less guaranteed cashback. */
  cost: number | null;
  /** Deposits: interest over the term. */
  earned: number | null;
}

export function bidFigures(bid: Bid, kind: BidKind): BidFigures {
  const c = bidCost(bid);
  const none = { apr: null, monthly: null, cost: null, earned: null };
  if (kind === "loan") return { rate: c.effectiveRate, apr: c.apr, monthly: c.monthly, cost: c.costOfCredit, earned: null };
  if (kind === "credit_line") return { ...none, rate: c.effectiveRate };
  // A "rate discount" benefit means points off what a borrower pays, so it never touches what a saver
  // earns: it stays in the extras, in the bank's words. Interest is simple, because the offer doesn't
  // say how the bank compounds or pays it out.
  const rate = c.headlineRate;
  const earned = kind === "deposit" && bid.amountOffered > 0 && bid.termMonths > 0
    ? (bid.amountOffered * rate * bid.termMonths) / 12
    : null;
  return { ...none, rate, earned };
}

const allEqual = (values: number[]) => values.every((v) => v === values[0]);
const sameAmount = (bids: Bid[]) => allEqual(bids.map((b) => b.amountOffered));
const sameTerm = (bids: Bid[]) => allEqual(bids.map((b) => b.termMonths));
const gaveFees = (bid: Bid) => !!bid.terms.quote;
/** Loans compare on APR only when every offer has one; an interest rate next to an APR isn't like for like. */
const allHaveApr = (bids: Bid[], kind: BidKind) =>
  kind === "loan" && bids.length > 0 && bids.every((b) => bidFigures(b, kind).apr !== null);
/** What the client's country calls the APR. Ficium staff set the name; an offer keeps the one it was made with. */
const aprName = (bids: Bid[]) => {
  const names = new Set(bids.map((b) => b.terms.quote?.apr_label).filter(Boolean));
  return names.size === 1 ? [...names][0]! : "APR";
};
const sameAprMethod = (bids: Bid[]) => new Set(bids.map((b) => b.terms.quote?.apr_method ?? "nominal")).size <= 1;

// ── Formatting ────────────────────────────────────────────────

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

function termText(months: number): string {
  if (months % 12 !== 0) return `${months} month${months === 1 ? "" : "s"}`;
  const years = months / 12;
  return `${years} year${years === 1 ? "" : "s"}`;
}

// ── Rows ──────────────────────────────────────────────────────

export interface BidCell {
  /** The figure or answer. null when the cell is only lines of text. */
  main: string | null;
  lines: string[];
  flag: Flag | null;
  /** The bank gave nothing here: main says so, quietly. */
  blank: boolean;
}

export interface BidRow {
  key: string;
  label: string;
  /** One per bid, in the order the bids were given. */
  cells: BidCell[];
}

const cell = (main: string | null, lines: (string | null | false)[] = [], flag: Flag | null = null): BidCell =>
  ({ main, lines: lines.filter((l): l is string => !!l), flag, blank: false });
const blank = (main: string): BidCell => ({ main, lines: [], flag: null, blank: true });

/** Marks a row's lowest or highest figure. Nothing when one is missing, or when they all read the same. */
function flags(values: (number | null)[], want: Flag | null, shown: (v: number) => string): (Flag | null)[] {
  const none = values.map(() => null);
  const known = values.filter((v): v is number => v !== null);
  if (!want || known.length < 2 || known.length < values.length) return none;
  const target = shown(want === "Lowest" ? Math.min(...known) : Math.max(...known));
  const hits = known.map((v) => shown(v) === target);
  return hits.every(Boolean) ? none : hits.map((hit) => (hit ? want : null));
}

/** The comparison, row by row. A row no bank filled in is left out. */
export function bidRows(bids: Bid[], kind: BidKind, asked: { amount: number; termMonths: number }): BidRow[] {
  const figures = bids.map((b) => bidFigures(b, kind));
  /** Every offer on a request is in the request's currency. */
  const money = (n: number) => formatAmount(Math.round(n), bids[0]?.currency);
  const want = FAVOURS[kind];
  const byApr = allHaveApr(bids, kind);
  const rows: BidRow[] = [];
  const add = (key: string, label: string, cells: BidCell[]) => rows.push({ key, label, cells });
  const figureRow = (key: string, label: string, values: (number | null)[], mark: Flag | null,
                     shown: (v: number) => string, lines: (b: Bid) => (string | false)[] = () => []) => {
    const marks = flags(values, mark, shown);
    add(key, label, bids.map((b, i) => values[i] === null ? blank("Not given") : cell(shown(values[i]!), lines(b), marks[i])));
  };

  if (figures.some((f) => f.apr !== null)) {
    figureRow("apr", `${aprName(bids)}, fees included`, figures.map((f) => f.apr), sameAprMethod(bids) ? want : null, formatRate);
  }
  // With an APR on every offer, the rate alone isn't marked: a low rate can hide high fees.
  figureRow("rate", RATE_LABEL[kind], figures.map((f) => f.rate), byApr ? null : want, formatRate, (b) => {
    const { rateDiscount, headlineRate } = bidCost(b);
    const { reference } = b.terms;
    return [
      kind !== "investment" && (b.rateType === "variable" ? "Variable: it can change" : "Fixed"),
      !!reference && `Follows ${reference.label} ${reference.margin_pct < 0 ? "−" : "+"} ${Math.abs(reference.margin_pct)}%`,
      want === "Lowest" && rateDiscount > 0 && `${formatRate(headlineRate)} before a guaranteed ${formatRate(rateDiscount)} discount`,
    ];
  });

  if (kind === "loan") {
    // A smaller loan always costs less, and a cost without fees looks lower, so mark only like for like.
    const compare = sameAmount(bids) ? want : null;
    const fees = bids.filter(gaveFees).length;
    figureRow("monthly", "Monthly payment", figures.map((f) => f.monthly), compare, money, (b) => {
      const { monthlyFees } = bidCost(b);
      return [monthlyFees > 0 && `Includes ${money(monthlyFees)} in fees`];
    });
    figureRow("cost", fees > 0 ? "Total cost: interest and fees" : "Total interest", figures.map((f) => f.cost),
      fees === 0 || fees === bids.length ? compare : null, money, (b) => {
        const { cashback } = bidCost(b);
        return [fees > 0 && !gaveFees(b) && "Without fees: not given", cashback > 0 && `After ${money(cashback)} cashback`];
      });
  }
  if (kind === "deposit") {
    figureRow("earned", "Interest you earn", figures.map((f) => f.earned), sameAmount(bids) && sameTerm(bids) ? want : null, money);
  }
  const borrowing = kind === "loan" || kind === "credit_line";
  if (bids.some((b) => b.terms.quote && (borrowing || b.terms.quote.fees.length > 0))) {
    add("fees", "Fees", bids.map((b) => {
      const { quote } = b.terms;
      if (!quote) return blank("Not given");
      return quote.fees.length === 0 ? cell(null, ["No fees"])
        : cell(null, quote.fees.map((f) => `${f.label}: ${money(f.amount)}${f.when === "monthly" ? " a month" : ""}`));
    }));
  }

  add("amount", kind === "loan" ? "Loan amount" : kind === "credit_line" ? "Limit" : "Amount", bids.map((b) => {
    if (!(b.amountOffered > 0)) return blank("Not given");
    const diff = b.amountOffered - asked.amount;
    return cell(money(b.amountOffered), [diff !== 0 && `${money(Math.abs(diff))} ${diff < 0 ? "less" : "more"} than you asked`, diff < 0 && counterReason(b.conditions)]);
  }));
  add("term", "Term", bids.map((b) => !(b.termMonths > 0) ? blank("Not given") : cell(termText(b.termMonths), [
    asked.termMonths > 0 && b.termMonths !== asked.termMonths && `You asked for ${termText(asked.termMonths)}`,
  ])));

  /** Words rather than figures: shown when at least one bank gave some. */
  const wordsRow = (key: string, label: string, of: (b: Bid) => string[], missing: string) => {
    const words = bids.map(of);
    if (words.some((w) => w.length > 0)) add(key, label, words.map((w) => w.length > 0 ? cell(null, w) : blank(missing)));
  };
  wordsRow("late", "Late payment", (b) => b.terms.late_charges ? [b.terms.late_charges] : [], "Not given");
  wordsRow("split", "Split", (b) => b.allocations.map((a) =>
    [`${a.productLabel}: ${money(a.amountOffered)}`, a.rate !== null && `at ${formatRate(a.rate)}`, a.termMonths && `for ${termText(a.termMonths)}`]
      .filter(Boolean).join(" ")), "Not given");
  wordsRow("extras", "Extras", (b) => b.benefits.map((x) =>
    `${x.title}${x.value_display ? `: ${x.value_display}` : ""}${x.is_guaranteed ? "" : " (not guaranteed)"}`), "None");
  wordsRow("conditions", "Conditions", (b) => b.conditionsText ? [b.conditionsText] : [], "None given");

  if (bids.some((b) => b.acceptBy)) {
    add("accept", "Accept by", bids.map((b) => b.acceptBy ? cell(day(b.acceptBy), [`at ${time(b.acceptBy)}`]) : blank("Not given")));
  }
  return rows;
}

/** What the figures mean or leave out. Said once, under the offers. */
export function bidNotes(bids: Bid[], kind: BidKind): string[] {
  if (kind === "investment") return ["Each return is what the bank quotes and may not be guaranteed, so we don't sort or mark these offers."];
  const notes: string[] = [];
  const fees = bids.filter(gaveFees).length;
  if (kind === "loan" || kind === "credit_line") {
    if (allHaveApr(bids, kind)) {
      const own = new Set(bids.map((b) => b.terms.quote?.apr_note).filter(Boolean));
      if (own.size === 0) notes.push(`${aprName(bids)} is the yearly cost of the loan with the bank's fees counted.`);
      for (const note of own) notes.push(`${aprName(bids)}: ${note}`);
      if (!sameAprMethod(bids)) notes.push(`The banks worked out ${aprName(bids)} in two ways, so it isn't marked. Compare the total cost.`);
    }
    if (fees === 0) {
      notes.push(`${kind === "loan" ? "Total interest leaves out bank fees. " : ""}Ask the bank for its fees before you accept.`);
    } else if (fees < bids.length) {
      notes.push("Not every bank gave its fees, so the costs aren't like for like. Ask before you accept.");
    }
  }
  if (kind === "loan" && !sameAmount(bids)) notes.push("The offers aren't for the same amount, so the payments and costs aren't like for like.");
  if (kind === "deposit") {
    notes.push("Interest you earn is an estimate, before any compounding. Ask the bank what happens if you withdraw early.");
    if (!sameAmount(bids) || !sameTerm(bids)) notes.push("The offers aren't for the same amount and term, so the interest isn't like for like.");
  }
  if (bids.some((b) => b.rateType === "variable")) notes.push("A variable rate can go up or down. The figures assume it stays as it is today.");
  return notes;
}

// ── Sorting: only what the client picks ───────────────────────

export type BidSort = "received" | keyof BidFigures;

/** The sorts that make sense for these offers. None where we can't say which end favours the client. */
export function sortOptions(bids: Bid[], kind: BidKind): { key: BidSort; label: string }[] {
  if (!FAVOURS[kind]) return [];
  const received = { key: "received", label: "Order received" } as const;
  if (kind === "deposit") return [received, { key: "rate", label: "Highest rate" }, { key: "earned", label: "Most interest earned" }];
  if (kind === "savings") return [received, { key: "rate", label: "Highest rate" }];
  if (kind === "credit_line") return [received, { key: "rate", label: "Lowest rate" }];
  return [
    received,
    allHaveApr(bids, kind) ? { key: "apr", label: `Lowest ${aprName(bids)}` } : { key: "rate", label: "Lowest rate" },
    { key: "monthly", label: "Lowest monthly payment" },
    { key: "cost", label: bids.some(gaveFees) ? "Lowest total cost" : "Lowest total interest" },
  ];
}

export function canStillAccept(bid: Bid, now = Date.now()): boolean {
  return !bid.acceptBy || new Date(bid.acceptBy).getTime() > now;
}

/**
 * Offers in the order the client picked; the order they arrived otherwise, and to settle ties.
 * Offers that have ended go last, because they can't be chosen any more.
 */
export function sortBids(bids: Bid[], kind: BidKind, sort: BidSort = "received", now = Date.now()): Bid[] {
  const at = (b: Bid) => Date.parse(b.submittedAt) || 0;
  const ended = (b: Bid) => Number(!canStillAccept(b, now));
  const key = sortOptions(bids, kind).some((o) => o.key === sort) ? sort : "received";
  const figure = new Map(bids.map((b) => {
    const value = key === "received" ? null : bidFigures(b, kind)[key];
    return [b.id, key === "apr" && value !== null ? comparableApr(b, value) : value];
  }));
  const direction = FAVOURS[kind] === "Highest" ? -1 : 1;
  const byFigure = (a: Bid, b: Bid) => {
    const x = figure.get(a.id) ?? null, y = figure.get(b.id) ?? null;
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x - y) * direction;
  };
  return [...bids].sort((a, b) => ended(a) - ended(b) || byFigure(a, b) || at(a) - at(b) || a.id.localeCompare(b.id));
}

// ── Summaries (dashboard, request cards) ──────────────────────

/** One yearly figure per offer, for lists: the APR (and its name) when every offer has one, else the interest rate. */
export function yearlyFigures(bids: Bid[], kind: BidKind): { name: string | null; figures: number[] } {
  const isApr = allHaveApr(bids, kind);
  return {
    name: isApr ? aprName(bids) : null,
    figures: bids.map((b) => { const f = bidFigures(b, kind); return isApr ? f.apr! : f.rate; }),
  };
}

/** The spread of offers, e.g. "6.50% – 7.00%". A range takes no side, for loans and deposits alike. */
export function rateRange(bids: Bid[], kind: BidKind): string | null {
  if (bids.length === 0) return null;
  const { name, figures } = yearlyFigures(bids, kind);
  const low = formatRate(Math.min(...figures)), high = formatRate(Math.max(...figures));
  return `${low === high ? low : `${low} – ${high}`}${name ? ` ${name}` : ""}`;
}
