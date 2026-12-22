import { describe, it, expect } from "vitest";
import { bidCost, byEffectiveCost, canStillAccept, headlineOf } from "./bidCost";
import { conditionsText, normalizeBenefit } from "@/individual/requests/api/requests";
import type { Bid, BidBenefit } from "@/individual/requests/api/requests";

const bid = (rate: number, benefits: BidBenefit[] = [], over: Partial<Bid> = {}): Bid => ({
  id: String(rate), requestId: "r", bankId: "b", institutionName: "Bank", rate, rateType: "fixed",
  amountOffered: 1_000_000, termMonths: 240, status: "submitted", source: "institution",
  benefits, ...over,
} as unknown as Bid);

const b = (over: Partial<BidBenefit>): BidBenefit =>
  ({ title: "x", value_display: null, is_guaranteed: true, cat_code: null, ...over });

describe("bidCost", () => {
  it("a guaranteed 0.25% discount lowers the rate and the cost", () => {
    const plain = bidCost(bid(0.075));
    const disc = bidCost(bid(0.075, [b({ value_amount: 0.0025, value_unit: "rate_pa" })]));
    expect(disc.effectiveRate).toBeCloseTo(0.0725, 10);
    expect(disc.rateDiscount).toBeCloseTo(0.0025, 10);
    expect(disc.costOfCredit!).toBeLessThan(plain.costOfCredit!);
  });

  it("cost of credit is interest minus cashback, not total repaid", () => {
    const c = bidCost(bid(0.075, [b({ value_amount: 5000, value_unit: "amount" })]));
    expect(c.totalRepaid! - 1_000_000 - 5000).toBeCloseTo(c.costOfCredit!, 6);
    expect(c.costOfCredit!).toBeLessThan(c.totalRepaid!);
  });

  it("non-guaranteed and fee benefits are listed, not priced", () => {
    const c = bidCost(bid(0.075, [
      b({ is_guaranteed: false, value_amount: 0.01, value_unit: "rate_pa" }),
      b({ value_amount: 0.5, value_unit: "fee_fraction" }),
      b({}),
    ]));
    expect(c.effectiveRate).toBe(0.075);
    expect(c.notCounted.map(n => n.reason)).toEqual(["not_guaranteed", "fee_unknown", "no_value"]);
  });

  it("a discount can't push the rate below zero, and 0% still prices", () => {
    const c = bidCost(bid(0.002, [b({ value_amount: 0.0025, value_unit: "rate_pa" })]));
    expect(c.effectiveRate).toBe(0);
    expect(c.monthly).toBeCloseTo(1_000_000 / 240, 6);
    expect(c.costOfCredit).toBeCloseTo(0, 6);
  });

  it("ranks by effective rate, not headline rate", () => {
    const a = bid(0.074);
    const c = bid(0.075, [b({ value_amount: 0.0025, value_unit: "rate_pa" })]);
    expect([a, c].sort(byEffectiveCost)[0]).toBe(c);
  });
});

describe("normalizeBenefit", () => {
  it("keeps well-formed numbers", () => {
    expect(normalizeBenefit({ title: "t", value_amount: "0.0025", value_unit: "rate_pa", is_guaranteed: true }))
      .toMatchObject({ value_amount: 0.0025, value_unit: "rate_pa", is_guaranteed: true });
  });

  it.each([
    [{ value_amount: 0.25, value_unit: "rate_pa" }],     // percent sent as a fraction: 25 points
    [{ value_amount: 50, value_unit: "fee_fraction" }],
    [{ value_amount: 10, value_unit: "pct_pa" }],         // portal's internal unit
    [{ value_amount: -5, value_unit: "amount" }],
    [{ value_amount: 5000 }],
  ])("falls back to wording only for %j", (raw) => {
    const n = normalizeBenefit({ title: "t", ...raw });
    expect(n.value_amount).toBeNull();
    expect(n.value_unit).toBeNull();
  });
});

describe("fees and APR", () => {
  // The Reserve Bank of India's worked example: 20,000 over 24 months at 15 %, 400 in fees, APR 17.07 %.
  const rbi = (over: Partial<Bid> = {}) => bid(0.15, [], { amountOffered: 20_000, termMonths: 24, terms: { quote: {
    pricing: "instalment_loan", fees: [{ label: "Fees", when: "upfront", amount: 400 }], upfront_fees: 400, monthly_fees: 0, apr: 0.1707 } }, ...over });

  it("shows the bank side's APR and counts the fee in the cost", () => {
    const c = bidCost(rbi());
    expect(c.apr).toBe(0.1707);
    expect(c.costOfCredit!).toBeCloseTo(c.monthly! * 24 - 20_000 + 400, 6);
    expect(headlineOf(rbi())).toEqual({ value: 0.1707, label: "APR, fees included" });
  });

  it("works the same APR out itself once a guaranteed benefit changes it", () => {
    const tiny = bidCost(rbi({ benefits: [b({ value_amount: 0.0001, value_unit: "amount" })] }));
    expect(tiny.apr!).toBeCloseTo(0.1707, 3);
    expect(bidCost(rbi({ benefits: [b({ value_amount: 0.01, value_unit: "rate_pa" })] })).apr!).toBeLessThan(0.162);
  });

  it("ranks a higher rate with no fees above a lower rate with heavy fees", () => {
    const q = (apr: number, up: number) => ({ quote: { pricing: "instalment_loan" as const, fees: [], upfront_fees: up, monthly_fees: 0, apr } });
    const cheapLooking = bid(0.08, [], { terms: q(0.095, 90_000) });
    const honest = bid(0.085, [], { terms: q(0.085, 0) });
    expect([cheapLooking, honest].sort(byEffectiveCost)[0]).toBe(honest);
  });

  it("uses the country's own name for the figure, and ranks across a change of method", () => {
    const q = (rate: number, apr: number, apr_method: "nominal" | "effective", apr_label?: string) => bid(rate, [], { terms: { quote: {
      pricing: "instalment_loan", fees: [], upfront_fees: 0, monthly_fees: 0, apr, apr_method, apr_label } } });
    const before = q(0.09, 0.09, "nominal");
    const after = q(0.0895, 0.0933, "effective", "Annual cost");
    expect(headlineOf(after).label).toBe("Annual cost, fees included");
    expect([before, after].sort(byEffectiveCost)[0]).toBe(after);
  });

  it("puts the highest rate first where the bank pays you, and never calls it APR", () => {
    const dep = (r: number) => bid(r, [], { terms: { quote: { pricing: "pays_customer", fees: [], upfront_fees: 0, monthly_fees: 0 } } });
    const low = dep(0.03), high = dep(0.05);
    expect([low, high].sort(byEffectiveCost)[0]).toBe(high);
    expect(headlineOf(high).label).toBe("a year, paid to you");
    expect(bidCost(high).costOfCredit).toBeNull();
  });
});

describe("accept by", () => {
  it("ends at the offer's own date; an old bid without one stays open", () => {
    const now = Date.parse("2026-12-22T10:00:00Z");
    expect(canStillAccept(bid(0.1, [], { acceptBy: "2026-12-22T10:01:00Z" }), now)).toBe(true);
    expect(canStillAccept(bid(0.1, [], { acceptBy: "2026-12-22T09:59:00Z" }), now)).toBe(false);
    expect(canStillAccept(bid(0.1, [], { acceptBy: null }), now)).toBe(true);
  });
  it("reads conditions from every channel", () => {
    expect([{ notes: "a" }, { text: "b" }, "c", {}, null].map(conditionsText)).toEqual(["a", "b", "c", null, null]);
  });
});
