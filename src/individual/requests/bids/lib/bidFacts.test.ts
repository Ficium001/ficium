import { describe, it, expect } from "vitest";
import { bidFigures, bidKind, bidNotes, bidRows, canStillAccept, rateRange, sortBids, sortOptions } from "./bidFacts";
import type { Bid, BidBenefit } from "@/individual/requests/api/requests";

const bid = (id: string, rate: number, over: Partial<Bid> = {}): Bid => ({
  id, requestId: "r", bankId: id, institutionName: `Bank ${id}`, rate, rateType: "fixed",
  amountOffered: 1_000_000, currency: "MUR", termMonths: 60, terms: {}, acceptBy: null, conditions: {}, conditionsText: null, status: "submitted",
  submittedAt: "2026-12-20T08:00:00Z", createdAt: "2026-12-20T08:00:00Z", source: "institution",
  benefits: [], allocations: [], institutionDisclosure: "named", identityShared: false, ...over,
});
/** An offer whose fees the bank gave: APR as the bank side works it out. */
const quoted = (id: string, rate: number, apr: number, upfront = 0, over: Partial<Bid> = {}) => bid(id, rate, {
  terms: { quote: { pricing: "instalment_loan", upfront_fees: upfront, monthly_fees: 0, apr,
    fees: upfront ? [{ label: "Processing fee", when: "upfront", amount: upfront }] : [] } }, ...over });
const benefit = (over: Partial<BidBenefit>): BidBenefit =>
  ({ title: "Perk", value_display: null, is_guaranteed: true, cat_code: null, ...over });
const asked = { amount: 1_000_000, termMonths: 60 };
const row = (bids: Bid[], product: string, key: string) => bidRows(bids, bidKind(product), asked).find((r) => r.key === key)!;
const marks = (bids: Bid[], product: string, key: string) => row(bids, product, key).cells.map((c) => c.flag);
const ids = (bids: Bid[]) => bids.map((b) => b.id);

describe("deposits: a higher rate earns more", () => {
  const deposits = [bid("a", 0.045, { termMonths: 12, amountOffered: 500_000 }), bid("b", 0.03, { termMonths: 12, amountOffered: 500_000 })];

  it("marks the highest rate, never the lowest", () => {
    expect(marks(deposits, "fixed_deposit", "rate")).toEqual(["Highest", null]);
  });
  it("shows interest earned, not a cost, a monthly payment or an APR", () => {
    expect(row(deposits, "fixed_deposit", "earned").cells[0].main).toBe("MUR 22,500");
    for (const key of ["cost", "monthly", "apr"]) expect(row(deposits, "fixed_deposit", key)).toBeUndefined();
  });
  it("sorts the highest rate first when the client asks for it", () => {
    expect(ids(sortBids([deposits[1], deposits[0]], "deposit", "rate"))).toEqual(["a", "b"]);
  });
  it("never lowers what a saver earns because of a 'rate discount' benefit", () => {
    const perk = benefit({ value_amount: 0.0025, value_unit: "rate_pa" });
    expect(bidFigures(bid("a", 0.04, { benefits: [perk] }), "deposit").rate).toBe(0.04);
  });
  it("leaves interest unmarked when amounts or terms differ, and says why", () => {
    const mixed = [deposits[0], bid("c", 0.05, { termMonths: 24, amountOffered: 500_000 })];
    expect(marks(mixed, "fixed_deposit", "earned")).toEqual([null, null]);
    expect(bidNotes(mixed, "deposit").join(" ")).toMatch(/isn't like for like/);
  });
});

describe("loans", () => {
  const short = bid("short", 0.07), long = bid("long", 0.069, { termMonths: 120 });

  it("marks each row on its own, so one bank can be lowest on payment and another on cost", () => {
    expect(marks([short, long], "personal_loan", "rate")).toEqual([null, "Lowest"]);
    expect(marks([short, long], "personal_loan", "monthly")).toEqual([null, "Lowest"]);
    expect(marks([short, long], "personal_loan", "cost")).toEqual(["Lowest", null]);
  });
  it("doesn't mark a smaller loan as cheaper", () => {
    const partial = bid("partial", 0.07, { amountOffered: 600_000 });
    expect(marks([short, partial], "personal_loan", "monthly")).toEqual([null, null]);
    expect(row([short, partial], "personal_loan", "amount").cells[1].lines).toEqual(["MUR 400,000 less than you asked"]);
    expect(bidNotes([short, partial], "loan").join(" ")).toMatch(/aren't for the same amount/);
  });
  it("says why a bank offers less, and only then", () => {
    const why = { conditions: { counter_reason: " This is the most we can lend on your income. " } };
    const lines = (over: Partial<Bid>) => row([bid("a", 0.07, { ...why, ...over })], "personal_loan", "amount").cells[0].lines;
    expect(lines({ amountOffered: 600_000 })).toEqual(["MUR 400,000 less than you asked", "This is the most we can lend on your income."]);
    expect(lines({})).toEqual([]);
  });
  it("marks nothing when the figures read the same", () => {
    expect(marks([bid("a", 0.07), bid("b", 0.070001)], "mortgage", "rate")).toEqual([null, null]);
  });
  it("applies a guaranteed discount and shows the rate before it", () => {
    const cells = row([bid("a", 0.0725, { benefits: [benefit({ value_amount: 0.0025, value_unit: "rate_pa" })] })], "mortgage", "rate").cells;
    expect(cells[0].main).toBe("7.00%");
    expect(cells[0].lines).toContain("7.25% before a guaranteed 0.25% discount");
  });
  it("warns about variable rates and shows a different term next to what was asked", () => {
    expect(bidNotes([bid("v", 0.065, { rateType: "variable" })], "loan").join(" ")).toMatch(/variable rate can go up/);
    expect(row([long], "personal_loan", "term").cells[0]).toMatchObject({ main: "10 years", lines: ["You asked for 5 years"] });
  });
});

describe("fees and APR", () => {
  const cheapLooking = quoted("fees", 0.07, 0.0742, 10_000), noFees = quoted("none", 0.0725, 0.0725);

  it("marks the lowest APR and not the lower rate that hides a fee", () => {
    const bids = [cheapLooking, noFees];
    expect(marks(bids, "personal_loan", "apr")).toEqual([null, "Lowest"]);
    expect(marks(bids, "personal_loan", "rate")).toEqual([null, null]);
    expect(marks(bids, "personal_loan", "cost")).toEqual([null, "Lowest"]);
    expect(row(bids, "personal_loan", "fees").cells.map((c) => c.lines)).toEqual([["Processing fee: MUR 10,000"], ["No fees"]]);
    expect(sortOptions(bids, "loan").map((o) => o.label)).toEqual(["Order received", "Lowest APR", "Lowest monthly payment", "Lowest total cost"]);
    expect(ids(sortBids(bids, "loan", "apr"))).toEqual(["none", "fees"]);
  });
  it("uses the country's own name and explanation for the APR", () => {
    const kenyan = (id: string, apr: number) => {
      const b = quoted(id, 0.09, apr);
      b.terms.quote!.apr_label = "Annual cost"; b.terms.quote!.apr_note = "Set out by the central bank.";
      return b;
    };
    const bids = [kenyan("a", 0.09), kenyan("b", 0.1)];
    expect(row(bids, "personal_loan", "apr").label).toBe("Annual cost, fees included");
    expect(sortOptions(bids, "loan")[1].label).toBe("Lowest Annual cost");
    expect(rateRange(bids, "loan")).toBe("9.00% – 10.00% Annual cost");
    expect(bidNotes(bids, "loan")).toContain("Annual cost: Set out by the central bank.");
  });
  it("doesn't mark APRs worked out in two ways, but still sorts them on one scale", () => {
    const before = quoted("before", 0.09, 0.09), after = quoted("after", 0.0895, 0.0933);
    before.terms.quote!.apr_method = "nominal"; after.terms.quote!.apr_method = "effective";
    expect(marks([before, after], "personal_loan", "apr")).toEqual([null, null]);
    expect(ids(sortBids([before, after], "loan", "apr"))).toEqual(["after", "before"]);
    expect(bidNotes([before, after], "loan").join(" ")).toMatch(/worked out APR in two ways/);
  });
  it("won't compare an APR with a rate, or a cost with fees against one without", () => {
    const bids = [noFees, bid("old", 0.07)];
    expect(marks(bids, "personal_loan", "apr")).toEqual([null, null]);
    expect(marks(bids, "personal_loan", "cost")).toEqual([null, null]);
    expect(row(bids, "personal_loan", "fees").cells[1]).toMatchObject({ main: "Not given", blank: true });
    expect(sortOptions(bids, "loan").map((o) => o.key)).toEqual(["received", "rate", "monthly", "cost"]);
    expect(bidNotes(bids, "loan").join(" ")).toMatch(/Not every bank gave its fees/);
  });
  it("says fees are left out when no bank gave them", () => {
    expect(row([bid("a", 0.07), bid("b", 0.08)], "personal_loan", "cost").label).toBe("Total interest");
    expect(bidNotes([bid("a", 0.07)], "loan").join(" ")).toMatch(/leaves out bank fees/);
  });
});

describe("cards and overdrafts have no monthly payment or total cost to compare", () => {
  it("shows the rate and the limit only", () => {
    expect(bidRows([bid("a", 0.18), bid("b", 0.2)], "credit_line", asked).map((r) => r.key)).toEqual(["rate", "amount", "term"]);
  });
});

describe("investments are never sorted or marked", () => {
  it.each(["equities", "unit_trust", "government_bonds", "offshore_investment", "investment_account", "mixed_portfolio", "something_new"])("%s", (product) => {
    const kind = bidKind(product), bids = [bid("a", 0.05), bid("b", 0.09)];
    expect(sortOptions(bids, kind)).toEqual([]);
    expect(ids(sortBids(bids, kind, "rate"))).toEqual(["a", "b"]);
    expect(bidRows(bids, kind, asked).flatMap((r) => r.cells.map((c) => c.flag)).every((f) => f === null)).toBe(true);
  });
});

describe("order", () => {
  const first = bid("first", 0.08, { submittedAt: "2026-12-20T08:00:00Z" });
  const second = bid("second", 0.06, { submittedAt: "2026-12-20T09:00:00.5+00:00" });
  const now = Date.parse("2026-12-22T10:00:00Z");

  it("is the order the offers arrived until the client picks a sort", () => {
    expect(ids(sortBids([second, first], "loan"))).toEqual(["first", "second"]);
    expect(ids(sortBids([first, second], "loan", "rate"))).toEqual(["second", "first"]);
  });
  it("puts an offer without the figure last", () => {
    const empty = bid("empty", 0.05, { amountOffered: 0, submittedAt: "2026-12-20T07:00:00Z" });
    expect(ids(sortBids([empty, first, second], "loan", "monthly"))).toEqual(["second", "first", "empty"]);
  });
  it("puts offers that have ended last, whatever the sort", () => {
    const ended = bid("ended", 0.01, { acceptBy: "2026-12-22T09:59:00Z", submittedAt: "2026-12-20T07:00:00Z" });
    expect(ids(sortBids([ended, first, second], "loan", "received", now))).toEqual(["first", "second", "ended"]);
    expect(ids(sortBids([ended, first, second], "loan", "rate", now))).toEqual(["second", "first", "ended"]);
  });
  it("an offer ends at its own date; an old one without a date stays open", () => {
    expect(canStillAccept(bid("a", 0.1, { acceptBy: "2026-12-22T10:01:00Z" }), now)).toBe(true);
    expect(canStillAccept(bid("a", 0.1, { acceptBy: "2026-12-22T09:59:00Z" }), now)).toBe(false);
    expect(canStillAccept(bid("a", 0.1), now)).toBe(true);
  });
});

describe("rateRange", () => {
  it("reads as a range or one rate, and says APR only when every offer has one", () => {
    expect(rateRange([bid("a", 0.07), bid("b", 0.065)], "loan")).toBe("6.50% – 7.00%");
    expect(rateRange([quoted("a", 0.07, 0.0742, 10_000), quoted("b", 0.0725, 0.0725)], "loan")).toBe("7.25% – 7.42% APR");
    expect(rateRange([quoted("a", 0.07, 0.0742, 10_000), bid("b", 0.065)], "loan")).toBe("6.50% – 7.00%");
    expect(rateRange([bid("a", 0.0725)], "deposit")).toBe("7.25%");
    expect(rateRange([], "loan")).toBeNull();
  });
});
