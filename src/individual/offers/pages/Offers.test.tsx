import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DEFAULT_CATALOG } from "@/individual/requests/catalog/defaults";
import type { Income } from "@/individual/requests/income/income";

type Q = { data?: unknown; isLoading?: boolean; isLoadingError?: boolean };
const q = vi.hoisted(() => ({ offers: {} as Q, requests: {} as Q, income: {} as Q, deals: {} as Q }));
vi.mock("../hooks/useOffers", () => ({ useOffers: () => q.offers }));
vi.mock("@/individual/requests/hooks/useRequests", () => ({ useMyRequests: () => q.requests }));
vi.mock("@/individual/money/portfolio/hooks/usePortfolio", () => ({ usePortfolio: (on: boolean) => (on ? q.deals : {}) }));
vi.mock("@/individual/requests/income/income", async (o) => ({ ...(await o<object>()), useIncome: () => q.income }));
vi.mock("@/individual/requests/catalog/useCatalog", async (o) => ({ ...(await o<object>()), useCatalog: () => ({ catalog: DEFAULT_CATALOG, loading: false }) }));
vi.mock("@/shared/ui", async () => ({ ...(await import("@/shared/ui/LoadError")), PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import Offers from "./Offers";

const post = (id: string, category: string, product: string, title: string, amount?: number, term?: number) => ({ id, category, product, title, text: "What it is.", ...(amount && { amount, term }) });
const HOME = post("a", "home", "mortgage", "A first home", 2_000_000, 240), CAR = post("b", "vehicle", "leasing", "A car", 1_200_000, 60),
  SAVE = post("c", "savings", "fixed_deposit", "Put money aside"), BIKE = post("d", "vehicle", "personal_loan", "A motorcycle", 100_000, 36), GONE = post("e", "savings", "gone", "Not one of our products");
const CATEGORIES = [{ code: "home", label: "Home" }, { code: "vehicle", label: "Vehicle" }, { code: "savings", label: "Savings" }];
const income = (amount: number | null = 52_000): Income => ({ work: "employed", income: amount, years: 3, income_currency: "MUR", income_amount: amount, confirmed_at: null, current: true,
  loans: [{ loan_type: "personal", bank_name: "x", outstanding_amount: 1, monthly_repayment: 4_000, remaining_months: 9 }] });
const request = (id: string, status: string, bidCount = 0, productType = "mortgage") => ({ id, productType, amount: 500_000, currency: "MUR", status, createdAt: "2027-01-01T00:00:00Z", bids: [], bidCount, rateRange: null });
const deal = (requestId: string, status: string) => ({ requestId, status, institutionName: "Blue Bay Bank", stages: [{ position: 1, label: "Papers", status: "completed" }, { position: 2, label: "Valuation", status: "active", slaDueAt: null }] });

function open(at = "/offers") {
  const router = createMemoryRouter([{ path: "/offers", element: <Offers /> }, { path: "*", element: <p>another page</p> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const titles = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const pressed = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent);
const text = () => document.body.textContent!;
beforeEach(() => { Object.assign(q, { offers: { data: { categories: CATEGORIES, posts: [HOME, CAR, SAVE, BIKE, GONE] } }, requests: { data: [] }, income: { data: income() }, deals: {} }); });

describe("offers that fit the client's pay, and the rest", () => {
  it("sorts loans by the pay and says why, and leaves out one that would open nothing", () => {
    open();
    expect(pressed()).toEqual(["Fits my pay2", "All"]);
    expect(titles()).toEqual(["A first home", "A motorcycle"]);
    expect(text()).toContain("your pay of Rs 52,000 a month and the Rs 4,000 you repay now");
    expect(text()).toContain("Home LoanA first homeWhat it is.36% of your pay with the loans you have.Example: Rs 2,000,000 over 20 yearsAbout Rs 14,502 a month");
    fireEvent.click(button(/^Others/));
    expect(titles()).toEqual(["A car", "Put money aside"]);
    expect(text()).toContain("56% of your pay with the loans you have.We count up to 40% as fitting.");
    expect(text()).toContain("Savings · Place a Deposit");
    expect(text()).not.toContain("Not one of our products");
  });

  it("filters by category, among those the open tab has, and keeps both in the address", () => {
    const router = open();
    expect(screen.queryByRole("button", { name: "Savings" })).toBeNull();
    fireEvent.click(button("Vehicle"));
    expect(titles()).toEqual(["A motorcycle"]);
    expect(router.state.location.search).toBe("?tab=fits&category=vehicle");
    fireEvent.click(button(/^Others/));
    expect(titles()).toEqual(["A car"]);
    fireEvent.click(button("Savings"));
    expect(titles()).toEqual(["Put money aside"]);
    fireEvent.click(button(/^Fits my pay/));   // it has none in Savings: all of them
    expect(titles()).toEqual(["A first home", "A motorcycle"]);
    fireEvent.click(button("Vehicle")); fireEvent.click(button("All"));
    expect(router.state.location.search).toBe("?tab=fits");
  });

  it("opens the tab and category of a link, and each offer on its product's page", () => {
    open("/offers?tab=others&category=vehicle");
    expect(titles()).toEqual(["A car"]);
    expect(screen.getByRole("link", { name: "A car" }).getAttribute("href")).toBe("/products/leasing?offer=b");
  });

  it("asks for the pay when we don't know it, and hides nothing meanwhile", () => {
    q.income = { data: { ...income(null), loans: [] } };
    open();
    expect(titles()).toEqual([]);
    expect(screen.getByRole("link", { name: "Add my pay" }).getAttribute("href")).toBe("/profile/pay");
    fireEvent.click(button(/^Others/));
    expect(titles()).toEqual(["A first home", "A car", "Put money aside", "A motorcycle"]);
    expect(text()).toContain("Example: Rs 1,200,000 over 5 years");
    expect(text()).not.toMatch(/\d% of your pay/);
  });

  it("opens where there is something: with savings only, that is Others", () => {
    q.offers = { data: { categories: CATEGORIES, posts: [SAVE] } };
    open();
    expect(pressed()).toEqual(["Others1"]);
    fireEvent.click(button("Fits my pay"));
    expect(text()).toContain("No loan here fits your pay right now");
  });

  it("never shows a failed load as empty", () => {
    q.offers = { isLoadingError: true }; q.income = { isLoadingError: true };
    open("/offers?tab=fits");
    expect(screen.getAllByRole("alert").map((a) => a.querySelector("p")!.textContent)).toEqual(["Offers couldn’t load.", "Your pay couldn’t load."]);
    expect(text()).not.toMatch(/No offers here|Add my pay/);
  });

  it("names no bank and gives no rate", () => {
    open();
    expect(text()).not.toMatch(/\d\s*%\s*(?:a year|per year|p\.?a\b|interest)/i);
    expect(text()).toContain("They name no bank and give no rate.");
  });
});

describe("what banks replied", () => {
  it("opens first when there is an offer to accept, and shows where each request stands", () => {
    q.requests = { data: [request("r1", "open", 2), request("r2", "open", 0, "fixed_deposit"), request("r3", "accepted", 1, "leasing"), request("r4", "accepted", 1), request("r5", "accepted", 1), request("r6", "expired"), request("r7", "awaiting_consent")] };
    q.deals = { data: [deal("r3", "active"), deal("r4", "completed")] };
    open();
    expect(pressed()).toEqual(["From banks2"]);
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

  it("a reply that arrives while they read doesn't move them to another tab", async () => {
    const router = open();
    expect(pressed()).toEqual(["Fits my pay2", "All"]);
    q.requests = { data: [request("r1", "open", 1)] };
    await act(() => router.navigate("/offers?drawn=again"));
    expect(button(/^From banks/).textContent).toBe("From banks1");
    expect(pressed()).toEqual(["Fits my pay2", "All"]);
  });

  it("without a request, says what comes here", () => {
    open("/offers?tab=banks");
    expect(text()).toContain("Nothing from banks right now");
    expect(screen.queryByRole("link", { name: "All my requests" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Category" })).toBeNull();
  });
});
