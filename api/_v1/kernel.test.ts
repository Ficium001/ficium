// @vitest-environment node
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "../v1.js";
import { briefFor, portfolioBriefFor } from "./brief.js";
import { createFloodGuard } from "./flood.js";
import { answerFor, subjectOf } from "./kernel.js";

// What needs a database is in server/v1.db.test.ts.

describe("what a failed query means for the borrower", () => {
  it("passes on our own rules, and never Postgres's words", () => {
    expect(answerFor({ code: "42501", hint: "income_required", message: "Tell us what you earn before you post this request." }).code).toBe("INCOME_REQUIRED");
    expect(answerFor({ code: "42501", hint: "kyc_required", message: "Verify your identity before you post a request." }))
      .toEqual({ status: 403, code: "KYC_REQUIRED", error: "Verify your identity before you post a request." });
    expect(answerFor({ code: "22023", message: "The term must be between 6 and 60 months." }).error).toBe("The term must be between 6 and 60 months.");
    for (const code of ["42501", "23505", "23514", "22P02", "42P01", "57014", ""]) {
      expect(answerFor({ code, message: 'violates constraint "secret_table_check"' }).error).not.toMatch(/secret_table/);
    }
  });
  it("says sign in again when the session ended", () => {
    expect(answerFor({ code: "PGRST303", message: "JWT expired" }).status).toBe(401);
    expect(answerFor({ message: '"exp" claim timestamp check failed' }).status).toBe(401); // storage's way of saying it
  });
  it("calls everything unknown our problem", () => {
    expect(answerFor({ code: "57014", message: "canceling statement due to statement timeout" })).toMatchObject({ status: 502, code: "DATABASE" });
  });
});

describe("whose token it says it is", () => {
  const token = (payload: unknown) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
  it("takes a UUID and nothing else", () => {
    expect(subjectOf(token({ sub: "5b1c3c8e-3f0a-4c5e-9d65-0a1b2c3d4e5f" }))).toBe("5b1c3c8e-3f0a-4c5e-9d65-0a1b2c3d4e5f");
    for (const bad of [null, "", "x", "a.b.c", token({}), token({ sub: 1 }), token({ sub: "x' or 1=1" }), token(null)]) expect(subjectOf(bad)).toBeNull();
  });
});

describe("the brake", () => {
  it("counts each caller apart, and lets go after a minute", () => {
    let t = 1_000;
    const flood = createFloodGuard(() => t, 2);
    expect([flood("a"), flood("a"), flood("b")]).toEqual([0, 0, 0]);
    t += 20_000;
    expect(flood("a")).toBe(40);
    t += 40_000;
    expect(flood("a")).toBe(0);
  });
});

const MU = { country: "MU", name: "Mauritius", currency: "MUR" };
describe("the brief every bank reads", () => {
  it("says where the client is, in that country's money", () => {
    expect(briefFor({ amount: 500000, purpose: "", preferredTermMonths: 12, productType: "mortgage" }, { country: "KE", name: "Kenya", currency: "KES" }))
      .toMatch(/^Kenya client seeking Mortgage of \S+\s500,000\./);
  });
  it("is made from the figures alone", () => {
    const ask = { amount: 500000, purpose: "", preferredTermMonths: 12, name: "Ana", email: "ana@example.test" };
    expect(briefFor({ ...ask, productType: "mortgage" }, MU)).toMatch(/^Mauritius client seeking Mortgage of \S+\s500,000\. Preferred term: 12 months\.$/);
    expect(portfolioBriefFor({
      ...ask, allocationMode: "institution_decides", decisionDeadline: "2027-01-31",
      allocations: [{ productType: "fixed_deposit", amount: null }, { productType: "unit_trust", amount: 100000 }],
    }, MU)).toMatch(/Requested split — Fixed Deposit: amount at institution's discretion; Unit Trust: \S+\s100,000\. Client is open .* Decision needed by 2027-01-31\.$/);
  });
});

describe("the list of operations", () => {
  it("has one operation per method and path, and only public data without signing in", () => {
    const names = OPERATIONS.map((o) => `${o.method} ${o.path}`);
    expect(new Set(names).size).toBe(names.length);
    expect(OPERATIONS.filter((o) => o.open).map((o) => o.path).sort()).toEqual(["/catalogue", "/countries", "/faqs", "/markets", "/markets/news", "/offer-posts", "/release-policy", "/settings"]);
  });
});
