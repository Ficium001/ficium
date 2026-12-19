import { describe, it, expect } from "vitest";
import { financedPct, parseMoney, splitProblem, withContribution, withCost, withFinancing } from "./financingSplit";

const L = { minFinancing: 100_000, maxFinancing: 5_000_000 };
const fmt = (n: number) => `MUR ${n}`;

describe("price = financing + contribution", () => {
  it("a first price finances it all: nothing out of pocket", () => {
    expect(withCost(100_000, null, L)).toEqual({ cost: 100_000, financing: 100_000, contribution: 0 });
  });
  it("financing 80k of 100k leaves 20k to the borrower", () => {
    const s = withFinancing(80_000, withCost(100_000, null, L), L);
    expect(s).toEqual({ cost: 100_000, financing: 80_000, contribution: 20_000 });
    expect(financedPct(s)).toBe(80);
  });
  it("a contribution lowers the financing", () => {
    expect(withContribution(30_000, withCost(100_000, null, L), L)).toEqual({ cost: 100_000, financing: 70_000, contribution: 30_000 });
  });
  it("never finances more than the price, nor puts in more than the price", () => {
    const s = withCost(100_000, null, L);
    expect(withFinancing(150_000, s, L).financing).toBe(100_000);
    expect(withContribution(150_000, s, L)).toEqual({ cost: 100_000, financing: 0, contribution: 100_000 });
  });
  it("a new price keeps the borrower's contribution", () => {
    const s = withContribution(50_000, withCost(400_000, null, L), L);
    expect(withCost(600_000, s, L)).toEqual({ cost: 600_000, financing: 550_000, contribution: 50_000 });
  });
  it("above the product's maximum, the rest is the borrower's", () => {
    expect(withCost(6_000_000, null, L)).toEqual({ cost: 6_000_000, financing: 5_000_000, contribution: 1_000_000 });
  });
  it("says what is missing", () => {
    expect(splitProblem(null, L, fmt)).toBe("Enter the price first.");
    expect(splitProblem(withCost(50_000, null, L), L, fmt)).toBe("Providers finance at least MUR 100000 for this.");
    expect(splitProblem(withCost(500_000, null, L), L, fmt)).toBeNull();
  });
  it("reads money however it is typed", () => {
    expect(parseMoney("1,250,000")).toBe(1_250_000);
    expect(parseMoney("1 250 000")).toBe(1_250_000);
    expect(parseMoney("")).toBe(0);
  });
});
