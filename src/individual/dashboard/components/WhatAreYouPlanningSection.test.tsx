import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DEFAULT_CATALOG } from "@/individual/requests/catalog/defaults";
import type { Catalog } from "@/individual/requests/catalog/types";

const mock = vi.hoisted(() => ({ catalog: null as unknown }));
vi.mock("@/individual/requests/catalog/useCatalog", async (o) => ({ ...(await o<object>()), useCatalog: () => ({ catalog: mock.catalog, loading: false }) }));
import { WhatAreYouPlanningSection } from "./WhatAreYouPlanningSection";

const copy = (): Catalog => structuredClone(DEFAULT_CATALOG);
const show = (c: Catalog) => { mock.catalog = c; return render(<MemoryRouter><WhatAreYouPlanningSection /></MemoryRouter>); };
const tiles = () => screen.getAllByRole("link").map((a) => a.getAttribute("href")!).filter((h) => h.startsWith("/products/"));

describe("what a client can ask for, on Home", () => {
  beforeEach(() => { mock.catalog = null; });

  it("every tile opens the product it names", () => {
    show(copy());
    expect(tiles().length).toBeGreaterThan(9);
    for (const href of tiles()) {
      const p = DEFAULT_CATALOG.products.find((x) => `/products/${x.code}` === href)!;
      const tile = screen.getAllByRole("link").find((a) => a.getAttribute("href") === href)!;
      expect(tile.textContent).toContain(p.label);
      expect(tile.textContent).toContain(p.hint);
    }
  });

  it("follows the admin site: a new name shows, and a product switched off or taken off Home goes", () => {
    const c = copy();
    c.products.find((p) => p.code === "mortgage")!.label = "House Loan";
    c.products.find((p) => p.code === "leasing")!.active = false;
    c.products.find((p) => p.code === "credit_card")!.home = false;
    show(c);
    expect(screen.getByText("House Loan")).toBeTruthy();
    expect(tiles()).not.toContain("/products/leasing");
    expect(tiles()).not.toContain("/products/credit_card");
  });

  it("shows everything on offer when the admin site has chosen nothing for Home", () => {
    const c = copy();
    for (const p of c.products) delete p.home;
    show(c);
    expect(tiles().length).toBe(c.products.filter((p) => p.active).length);
  });

  it("puts borrowing, saving and investing apart, and leaves out an empty group", () => {
    const c = copy();
    for (const p of c.products) if (["fixed_deposit", "savings_plan"].includes(p.code)) p.home = false;
    show(c);
    expect(screen.getByText("Financing").parentElement!.textContent).toContain("Home Loan");
    expect(screen.getByText("Invest").parentElement!.textContent).toContain("Unit Trusts");
    expect(screen.queryByText("Save & Earn")).toBeNull();
  });
});
