import { describe, it, expect } from "vitest";
import { DEFAULT_CATALOG } from "./defaults";
import { catalogProblems, parseCatalog, type Catalog } from "./types";
import { productForLink } from "./useCatalog";

const copy = (): Catalog => structuredClone(DEFAULT_CATALOG);

describe("product catalogue", () => {
  it("the built-in catalogue is valid", () => {
    expect(catalogProblems(DEFAULT_CATALOG)).toEqual([]);
    expect(parseCatalog(DEFAULT_CATALOG)).not.toBeNull();
  });
  it("every product asks at least one question (overdraft used to ask none)", () => {
    for (const p of DEFAULT_CATALOG.products) expect(p.questions.length, p.code).toBeGreaterThan(0);
  });
  it("refuses limits that contradict each other", () => {
    const c = copy(); c.products[0].minAmount = c.products[0].maxAmount + 1;
    expect(catalogProblems(c).join()).toMatch(/minimum amount is above the maximum/);
    expect(parseCatalog(c)).toBeNull();
  });
  it("refuses a field asked twice in one product", () => {
    const c = copy(); const p = c.products.find(x => x.code === "personal_loan")!;
    p.questions.push({ ...p.questions.find(q => q.key === "purpose")! });
    expect(catalogProblems(c).join()).toMatch(/"purpose" is asked twice/);
  });
  it("refuses a quiz result pointing at an unknown product", () => {
    const c = copy(); c.quiz.buckets[0].products = ["nope"];
    expect(catalogProblems(c).join()).toMatch(/unknown product "nope"/);
  });
  it("refuses a catalogue offering nothing", () => {
    const c = copy(); c.products.forEach(p => { p.active = false; });
    expect(catalogProblems(c)).toContain("At least one product must be offered.");
  });
  it("refuses an unknown shape", () => {
    expect(parseCatalog({ version: 2 })).toBeNull();
    expect(parseCatalog(null)).toBeNull();
  });
  it("renovation and education are personal loans to a bank, with the same limits", () => {
    const by = (code: string) => DEFAULT_CATALOG.products.find(p => p.code === code)!;
    const limits = ({ productType, minAmount, maxAmount, minTerm, maxTerm }: Catalog["products"][number]) => ({ productType, minAmount, maxAmount, minTerm, maxTerm });
    expect(limits(by("renovation_loan"))).toEqual(limits(by("personal_loan")));
    expect(limits(by("education_loan"))).toEqual(limits(by("personal_loan")));
  });
  it("every product says what it is, and a day somebody checked it", () => {
    for (const p of DEFAULT_CATALOG.products) expect(p.info?.checkedOn, p.code).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
  it("opens a product from its link word, its code or its type", () => {
    expect(productForLink(DEFAULT_CATALOG, "vehicle")?.code).toBe("leasing");
    expect(productForLink(DEFAULT_CATALOG, "mortgage")?.code).toBe("mortgage");
    // Each used to open another product: a personal loan twice, and an investment form for a savings account.
    expect(productForLink(DEFAULT_CATALOG, "renovation")?.label).toBe("Renovation Loan");
    expect(productForLink(DEFAULT_CATALOG, "education")?.label).toBe("Education Loan");
    expect(productForLink(DEFAULT_CATALOG, "savings")?.code).not.toBe("investment_account");
    const c = copy(); c.products.find(p => p.code === "leasing")!.active = false;
    expect(productForLink(c, "vehicle")).toBeUndefined();
  });
});
