import { describe, it, expect } from "vitest";
import { dossierSchema } from "./dossier";

const base = {
  employmentStatus: "unemployed", monthlyIncome: 0, additionalIncome: 0, dependants: 0,
  hasExistingLoans: false, loans: [], taxResidency: "MU", isPep: false,
  missedRepayments: false, blacklisted: false, bankruptcy: false, legalDisputes: false,
};
const creditError = (v: object) => {
  const r = dossierSchema.safeParse({ ...base, ...v });
  return r.success ? null : r.error.issues.find((i) => i.path[0] === "creditHistoryNone")?.message ?? null;
};

describe("credit history needs an explicit answer", () => {
  it("refuses nothing ticked", () => {
    expect(creditError({})).toBe("Tick the ones that apply, or None of these");
  });
  it("accepts None of these, or any item", () => {
    expect(creditError({ creditHistoryNone: true })).toBeNull();
    expect(creditError({ missedRepayments: true })).toBeNull();
  });
});
