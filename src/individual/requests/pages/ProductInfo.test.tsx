import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DEFAULT_CATALOG } from "../catalog/defaults";
import type { Catalog } from "../catalog/types";

const mock = vi.hoisted(() => ({ catalog: null as unknown, kyc: "verified" as string | undefined }));
vi.mock("../catalog/useCatalog", async (o) => ({ ...(await o<object>()), useCatalog: () => ({ catalog: mock.catalog, loading: false }) }));
vi.mock("@/individual/dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: mock.kyc && { kycStatus: mock.kyc } }) }));
vi.mock("@/shared/ui", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import ProductInfo from "./ProductInfo";

function open(code: string) {
  const router = createMemoryRouter([
    { path: "/products/:code", element: <ProductInfo /> }, { path: "/requests/new", element: <p>all products</p> },
  ], { initialEntries: [`/products/${code}`] });
  return render(<RouterProvider router={router} />).container;
}
const start = () => screen.getAllByRole("link").at(-1)!;

beforeEach(() => { mock.catalog = structuredClone(DEFAULT_CATALOG); mock.kyc = "verified"; });

describe("what a product is, before asking for it", () => {
  it("says what it is, who can ask, the rules, the papers and what to know", () => {
    const text = open("mortgage").textContent!;
    for (const words of ["Home Loan", "5 to 30 years", "half of your pay", "Title deed or sale agreement", "have the property sold",
      "Last checked on 26 December 2026. Source: Bank of Mauritius."]) expect(text).toContain(words);
    expect(start().getAttribute("href")).toBe("/requests/new?type=mortgage");
  });

  it("opens every product on offer, and never states a rate or a return", () => {
    for (const p of DEFAULT_CATALOG.products.filter((x) => x.active)) {
      const view = open(p.code);
      expect(view.querySelector("h1")!.textContent, p.code).toBe(p.label);
      expect(view.textContent, p.code).not.toMatch(/\d\s*%\s*(?:a year|per year|per annum|p\.?\s?a\b|interest|return)/i);
      view.remove();
    }
  });

  it("never states how much can be asked for, and the term only where it is asked", () => {
    for (const p of DEFAULT_CATALOG.products.filter((x) => x.active)) {
      expect(open(p.code).textContent, p.code).not.toMatch(/You can ask for|You can put in|Each month\s*Rs/);
    }
    expect(open("mortgage").textContent).toContain("5 to 30 years");
    expect(open("credit_card").textContent).not.toMatch(/How long/);
    expect(open("equities").querySelector("dl")).toBeNull();
  });

  it("reads before the ID check, which then comes first", () => {
    mock.kyc = "pending";
    expect(open("personal_loan").textContent).toContain("You can ask once we have checked your ID.");
    expect(start().getAttribute("href")).toBe("/onboarding/kyc");
  });

  it("does not send somebody whose ID we are checking back to the start", () => {
    mock.kyc = "under_review";
    open("personal_loan");
    expect(start().getAttribute("href")).toBe("/onboarding/kyc-pending");
  });

  it("a product that is off or unknown opens the list instead", () => {
    (mock.catalog as Catalog).products.find((p) => p.code === "leasing")!.active = false;
    expect(open("leasing").textContent).toBe("all products");
    expect(open("nope").textContent).toBe("all products");
  });

  it("still opens a product whose page nobody has written", () => {
    delete (mock.catalog as Catalog).products.find((p) => p.code === "mortgage")!.info;
    const text = open("mortgage").textContent!;
    expect(text).toContain("Buy, build or refinance a home");
    expect(text).not.toContain("Main rules");
  });
});
