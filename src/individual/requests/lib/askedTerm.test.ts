import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOG } from "../catalog/defaults";
import { askedTerm, monthsIn, TERM_KEY, termsOffered } from "./askedTerm";

const deposit = DEFAULT_CATALOG.products.find((p) => p.code === "fixed_deposit")!;
const options = deposit.questions.find((q) => q.key === TERM_KEY)!.options!;

describe("how long a client asks for", () => {
  it("reads months and years", () => {
    expect(["3 months", "1 year", "18 months", "5 years", "Flexible", "1–2 years", undefined].map(monthsIn)).toEqual([3, 12, 18, 60, null, null, null]);
  });
  it("sends the length picked, not the usual one", () => {
    expect(askedTerm(deposit, { [TERM_KEY]: "2 years" })).toBe(24);
    expect(askedTerm(deposit, { [TERM_KEY]: "Flexible" })).toBe(12);
    expect(askedTerm(deposit, { __term: "36" })).toBe(36);
    expect(askedTerm(deposit, { __term: "12", [TERM_KEY]: "5 years" }), "after the quiz").toBe(60);
  });
  it("a deposit goes up to 5 years, and every length is one the database accepts", () => {
    expect(options).toContain("5 years");
    expect(termsOffered(deposit, options)).toEqual(options);
    expect(termsOffered({ minTerm: 6, maxTerm: 36 }, options)).toEqual(["6 months", "9 months", "1 year", "18 months", "2 years", "3 years", "Flexible"]);
  });
});
