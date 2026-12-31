import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DEFAULT_CATALOG } from "@/individual/requests/catalog/defaults";
import type { Income } from "@/individual/requests/income/income";

type Q = { data?: unknown; isLoading?: boolean; isLoadingError?: boolean };
const q = vi.hoisted(() => ({ offers: {} as Q, requests: {} as Q, income: {} as Q, deals: {} as Q, saved: {} as Q, save: vi.fn() }));
vi.mock("../hooks/useOffers", () => ({ useOffers: () => q.offers }));
vi.mock("../hooks/useSaved", () => ({ useSaved: () => ({ query: q.saved, ids: q.saved.data ?? [], save: q.save, failed: false }) }));
vi.mock("@/individual/requests/hooks/useRequests", () => ({ useMyRequests: () => q.requests }));
vi.mock("@/individual/money/portfolio/hooks/usePortfolio", () => ({ usePortfolio: (on: boolean) => (on ? q.deals : {}) }));
vi.mock("@/individual/requests/income/income", async (o) => ({ ...(await o<object>()), useIncome: () => q.income }));
vi.mock("@/individual/requests/catalog/useCatalog", async (o) => ({ ...(await o<object>()), useCatalog: () => ({ catalog: DEFAULT_CATALOG, loading: false }) }));
vi.mock("@/shared/ui", async () => ({ ...(await import("@/shared/ui/LoadError")), PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import Offers from "./Offers";
import Replies from "./Replies";

const post = (id: string, category: string, product: string, title: string, amount?: number, term?: number) => ({ id, category, product, title, text: "What it is.", ...(amount && { amount, term }) });
const HOME = post("a", "home", "mortgage", "A first home", 2_000_000, 240), CAR = post("b", "vehicle", "leasing", "A car", 1_200_000, 60),
  SAVE = post("c", "savings", "fixed_deposit", "Put money aside"), BIKE = post("d", "vehicle", "personal_loan", "A motorcycle", 100_000, 36), GONE = post("e", "savings", "gone", "Not one of our products");
const CATEGORIES = [{ code: "home", label: "Home" }, { code: "vehicle", label: "Vehicle" }, { code: "savings", label: "Savings" }];
const income = (amount: number | null = 52_000): Income => ({ work: "employed", income: amount, years: 3, income_currency: "MUR", income_amount: amount, confirmed_at: null, current: true,
  loans: [{ loan_type: "personal", bank_name: "x", outstanding_amount: 1, monthly_repayment: 4_000, remaining_months: 9 }] });
const request = (id: string, status: string, bidCount = 0, productType = "mortgage") => ({ id, productType, amount: 500_000, currency: "MUR", status, createdAt: "2027-01-01T00:00:00Z", bids: [], bidCount, rateRange: null });
const deal = (requestId: string, status: string) => ({ requestId, status, institutionName: "Blue Bay Bank", stages: [{ position: 1, label: "Papers", status: "completed" }, { position: 2, label: "Valuation", status: "active", slaDueAt: null }] });

function open(at = "/offers") {
  const router = createMemoryRouter([{ path: "/offers", element: <Offers /> }, { path: "/offers/replies", element: <Replies /> }, { path: "*", element: <p>another page</p> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const titles = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const pressed = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent);
const text = () => document.body.textContent!;
beforeEach(() => { Object.assign(q, { offers: { data: { categories: CATEGORIES, posts: [HOME, CAR, SAVE, BIKE, GONE] } }, requests: { data: [] }, income: { data: income() }, deals: {}, saved: { data: ["c"] } }); q.save.mockReset(); });

describe("offers", () => {
  it("shows them all, categories on top, and marks what fits the pay without writing the pay", () => {
    open();
    expect(screen.getAllByRole("button").slice(0, 6).map((b) => b.textContent!.trim())).toEqual(["All", "Home", "Vehicle", "Savings", "Fits my pay", "Saved"]);
    expect(pressed()).toEqual(["All", " Saved"]);   // the category, and the one they saved
    expect(titles()).toEqual(["A first home", "A car", "Put money aside", "A motorcycle"]);   // not one that would open nothing
    expect(screen.getAllByRole("article").map((a) => /Fits your pay/.test(a.textContent!))).toEqual([true, false, false, true]);
    expect(text()).toContain("Example: Rs 2,000,000 over 20 years");
    expect(text()).not.toMatch(/52,000|4,000|\d% of/);
  });

  it("filters by category, by pay and by what they saved, together, and keeps them in the address", () => {
    const router = open();
    fireEvent.click(button("Vehicle"));
    expect(titles()).toEqual(["A car", "A motorcycle"]);
    fireEvent.click(button("Fits my pay"));
    expect(titles()).toEqual(["A motorcycle"]);
    expect(router.state.location.search).toBe("?category=vehicle&fits=1");
    fireEvent.click(button("All"));
    expect(titles()).toEqual(["A first home", "A motorcycle"]);
    fireEvent.click(button("Saved"));
    expect(text()).toContain("No loan here fits your pay right now");
    fireEvent.click(button("Fits my pay"));
    expect(titles()).toEqual(["Put money aside"]);
    fireEvent.click(button("Home"));
    expect(text()).toContain("Nothing saved here");
    fireEvent.click(button("Show all offers"));
    expect([titles().length, router.state.location.search]).toEqual([4, ""]);
  });

  it("opens the category and filters of a link, and each offer on its product's page", () => {
    open("/offers?category=home&fits=1");
    expect(screen.getByRole("link", { name: "A first home" }).getAttribute("href")).toBe("/products/mortgage?offer=a");
    expect(titles()).toEqual(["A first home"]);
  });

  it("saves one, and takes it off the list again", () => {
    open();
    fireEvent.click(button("Save: A car")); fireEvent.click(button("Save: Put money aside"));
    expect(q.save.mock.calls).toEqual([["b", true], ["c", false]]);
  });

  it("asks for the pay only when they filter by it", () => {
    q.income = { data: { ...income(null), loans: [] } };
    open();
    expect(titles()).toHaveLength(4);
    expect(text()).not.toContain("Fits your pay");
    fireEvent.click(button("Fits my pay"));
    expect(titles()).toEqual([]);
    expect(screen.getByRole("link", { name: "Add my pay" }).getAttribute("href")).toBe("/profile/pay");
  });

  it("never shows a failed load as empty", () => {
    q.income = { isLoadingError: true }; q.saved = { isLoadingError: true };
    open("/offers?fits=1&saved=1");
    expect(screen.getAllByRole("alert").map((a) => a.querySelector("p")!.textContent)).toEqual(["Your pay couldn’t load.", "Your saved offers couldn’t load."]);
    expect(text()).not.toMatch(/No loan here|Nothing saved|Add my pay/);
    document.body.replaceChildren();
    q.offers = { isLoadingError: true };
    open();
    expect(text()).toContain("Offers couldn’t load.");
    expect(text()).not.toContain("No offers right now");
  });

  it("names no bank and gives no rate", () => {
    open();
    expect(text()).not.toMatch(/\d\s*%/);
    expect(text()).toContain("They name no bank and give no rate.");
  });
});

describe("what banks replied", () => {
  it("is one line on the offers, while a request is going", () => {
    q.requests = { data: [request("r1", "open", 2), request("r2", "expired")] };
    open();
    expect(screen.getByRole("link", { name: "2 offers from banks to read" }).getAttribute("href")).toBe("/offers/replies");
    expect(titles()).toHaveLength(4);
    document.body.replaceChildren();
    q.requests = { data: [request("r1", "accepted", 2)] };
    open();
    expect(screen.getByRole("link", { name: "1 request with banks" })).toBeTruthy();
    document.body.replaceChildren();
    q.requests = { data: [request("r1", "expired", 2)] };
    open();
    expect(text()).not.toMatch(/from banks to read|with banks/);
  });

  it("and a page that shows where each request stands", () => {
    q.requests = { data: [request("r1", "open", 2), request("r2", "open", 0, "fixed_deposit"), request("r3", "accepted", 1, "leasing"), request("r4", "accepted", 1), request("r5", "accepted", 1), request("r6", "expired"), request("r7", "awaiting_consent")] };
    q.deals = { data: [deal("r3", "active"), deal("r4", "completed")] };
    open("/offers/replies");
    const rows = screen.getAllByRole("listitem").map((li) => [li.textContent, li.querySelector("a")!.getAttribute("href")]);
    expect(rows).toEqual([
      ["Mortgage, MUR 500,0002 offers to compare", "/requests/r1?tab=bids"],
      ["Fixed Deposit, MUR 500,000Waiting for banks to reply", "/requests/r2"],
      ["Leasing, MUR 500,000Blue Bay Bank. Step 2 of 2: Valuation.", "/requests/r3?tab=progress"],
      ["Mortgage, MUR 500,000Completed with Blue Bay Bank", "/money"],
      ["Mortgage, MUR 500,000You accepted an offer. See where it stands", "/requests/r5?tab=progress"],
      ["Mortgage, MUR 500,000Waiting for your partner to agree", "/requests/r7"],
    ]);
  });

  it("without a request, says what comes here", () => {
    open("/offers/replies");
    expect(text()).toContain("Nothing from banks right now");
    expect(screen.queryByRole("link", { name: "All my requests" })).toBeNull();
  });
});
