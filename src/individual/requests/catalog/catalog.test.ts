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
  it("opens a product from its link word, its code or its type", () => {
    expect(productForLink(DEFAULT_CATALOG, "vehicle")?.code).toBe("leasing");
    expect(productForLink(DEFAULT_CATALOG, "mortgage")?.code).toBe("mortgage");
    expect(productForLink(DEFAULT_CATALOG, "renovation")?.code).toBe("personal_loan");
    const c = copy(); c.products.find(p => p.code === "leasing")!.active = false;
    expect(productForLink(c, "vehicle")).toBeUndefined();
  });
});
