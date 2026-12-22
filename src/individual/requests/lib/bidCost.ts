// =============================================================
// Ficium — What a bid really costs, benefits included
//
// Banks attach benefits to bids ("0.25% off the rate", "MUR 5,000
// cashback"). Since contract 1.3.0 a benefit can carry its number:
//   rate_pa       reduction of the yearly rate, decimal fraction (0.0025)
//   fee_fraction  share of a fee waived, 0 to 1
//   amount        money in the bid's currency
//
// Only GUARANTEED benefits change the price. A non-guaranteed benefit
// is something the bank may give, and pricing a maybe would make one
// bid look cheaper than it is. A fee waiver can't be priced either:
// it doesn't say which of the bid's fees it waives. Both are listed, not counted.
//
// Fees: a bid now states every fee, and carries the bank side's APR
// (terms.quote). "APR" is only ever used for that figure or the same
// sum with guaranteed benefits taken off; the bank's interest rate
// alone is never called APR.
// =============================================================
import { monthlyRepayment } from "@/shared/lib/finance";
import type { Bid, BidBenefit } from "@/individual/requests/api/requests";

export interface BidCost {
  /** The bank's headline yearly rate, decimal fraction. */
  headlineRate: number;
  /** After guaranteed rate discounts, never below 0. */
  effectiveRate: number;
  /** Sum of guaranteed rate discounts actually applied. */
  rateDiscount: number;
  /** Guaranteed cash benefits, in the bid currency. */
  cashback: number;
  monthly: number | null;
  totalRepaid: number | null;
  /** Yearly cost with fees counted and guaranteed benefits taken off. null: not a loan, or fees unknown. */
  apr: number | null;
  /** The bank pays you (deposits, investments): a higher rate is better. */
  paysYou: boolean;
  /** Fees paid at the start, and each month, in the bid currency. */
  upfrontFees: number;
  monthlyFees: number;
  /** Interest and fees, minus guaranteed cashback: what borrowing costs you. */
  costOfCredit: number | null;
  /** Benefits shown but not in the price, and why. */
  notCounted: { benefit: BidBenefit; reason: "not_guaranteed" | "fee_unknown" | "no_value" }[];
}

const yearlyRate = (bid: Bid) => (bid.source === "institution" ? bid.rate : bid.rate / 100);

function repayment(principal: number, rate: number, months: number): number | null {
  if (!principal || !months) return null;
  // monthlyRepayment treats 0 as "missing"; a 0% effective rate is real here.
  return rate === 0 ? principal / months : monthlyRepayment(principal, rate, months);
}

/** Yearly rate at which `months` payments repay what you actually received. */
function aprOf(received: number, payment: number, months: number, method: "nominal" | "effective"): number | null {
  if (received <= 0 || payment <= 0 || months <= 0) return null;
  if (payment * months <= received) return 0;
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const m = (lo + hi) / 2;
    const worth = m < 1e-12 ? payment * months : (payment * (1 - (1 + m) ** -months)) / m;
    if (worth > received) lo = m; else hi = m;
  }
  return method === "effective" ? (1 + lo) ** 12 - 1 : lo * 12;
}

export function bidCost(bid: Bid): BidCost {
  const quote = bid.terms?.quote;
  const paysYou = quote?.pricing === "pays_customer";
  const upfrontFees = quote?.upfront_fees ?? 0;
  const monthlyFees = quote?.monthly_fees ?? 0;
  const headlineRate = yearlyRate(bid);
  let discount = 0;
  let cashback = 0;
  const notCounted: BidCost["notCounted"] = [];

  for (const b of bid.benefits ?? []) {
    if (b.value_amount == null || b.value_unit == null) {
      notCounted.push({ benefit: b, reason: "no_value" });
    } else if (!b.is_guaranteed) {
      notCounted.push({ benefit: b, reason: "not_guaranteed" });
    } else if (b.value_unit === "rate_pa") {
      discount += b.value_amount;
    } else if (b.value_unit === "amount") {
      cashback += b.value_amount;
    } else {
      notCounted.push({ benefit: b, reason: "fee_unknown" });
    }
  }

  // A rate discount lowers what you pay; it means nothing where the bank pays you.
  const rateDiscount = paysYou ? 0 : Math.min(discount, headlineRate);
  const effectiveRate = headlineRate - rateDiscount;
  if (paysYou) {
    return { headlineRate, effectiveRate, rateDiscount, cashback, monthly: null, totalRepaid: null, costOfCredit: null,
             apr: null, paysYou, upfrontFees, monthlyFees, notCounted };
  }
  const repay = repayment(bid.amountOffered, effectiveRate, bid.termMonths);
  const monthly = repay === null ? null : repay + monthlyFees;
  const totalRepaid = monthly === null ? null : monthly * bid.termMonths + upfrontFees;
  const costOfCredit = totalRepaid === null ? null : totalRepaid - bid.amountOffered - cashback;
  // The bank side's own figure when no benefit changes it, so both screens show the same number.
  const apr = quote?.apr == null || monthly === null ? null
    : rateDiscount === 0 && cashback === 0 ? quote.apr
    : aprOf(bid.amountOffered - upfrontFees + cashback, monthly, bid.termMonths, quote.apr_method ?? "nominal");

  return { apr, paysYou, upfrontFees, monthlyFees, headlineRate, effectiveRate, rateDiscount, cashback, monthly, totalRepaid,
           costOfCredit, notCounted };
}

/** One scale for ranking: offers made before and after a country changes its method still compare fairly. */
function comparable(bid: Bid, c: BidCost): number {
  if (c.apr === null) return c.effectiveRate;
  return bid.terms?.quote?.apr_method === "effective" ? 12 * ((1 + c.apr) ** (1 / 12) - 1) : c.apr;
}

/**
 * Best first. Loans: lowest APR (fees counted, guaranteed benefits taken off), or the rate on an
 * old bid without one; then more guaranteed cashback. Where the bank pays you: highest rate.
 */
export function byEffectiveCost(a: Bid, b: Bid): number {
  const ca = bidCost(a), cb = bidCost(b);
  if (ca.paysYou && cb.paysYou) return cb.headlineRate - ca.headlineRate || cb.cashback - ca.cashback;
  return comparable(a, ca) - comparable(b, cb) || cb.cashback - ca.cashback;
}

/** The figure to compare offers by, and its name. */
export function headlineOf(bid: Bid, cost: BidCost = bidCost(bid)): { value: number; label: string } {
  if (cost.apr !== null) return { value: cost.apr, label: `${bid.terms?.quote?.apr_label ?? "APR"}, fees included` };
  return { value: cost.effectiveRate, label: cost.paysYou ? "a year, paid to you" : `${bid.rateType} interest rate` };
}

export function canStillAccept(bid: Bid, now = Date.now()): boolean {
  return !bid.acceptBy || new Date(bid.acceptBy).getTime() > now;
}
