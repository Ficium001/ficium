import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { DEFAULT_CATALOG } from "../catalog/defaults";
import type { Catalog } from "../catalog/types";

const mock = vi.hoisted(() => ({ catalog: null as unknown, kyc: "verified" as string | undefined, income: {} as { data?: object }, offers: {} as { data?: object; isLoading?: boolean }, opened: vi.fn() }));
vi.mock("../income/income", async (o) => ({ ...(await o<object>()), useIncome: () => mock.income }));
vi.mock("@/individual/offers/hooks/useOffers", () => ({ useOffers: (on: boolean) => (on ? mock.offers : {}) }));
vi.mock("@/individual/offers/hooks/useSaved", () => ({ useSaved: () => ({ query: { data: [] }, ids: [], save: () => {} }) }));
vi.mock("@/individual/offers/lib/count", () => ({ count: mock.opened }));
vi.mock("../catalog/useCatalog", async (o) => ({ ...(await o<object>()), useCatalog: () => ({ catalog: mock.catalog, loading: false }) }));
vi.mock("@/individual/dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: mock.kyc && { kycStatus: mock.kyc } }) }));
vi.mock("@/shared/ui", () => ({ LoadError: () => null, PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
import ProductInfo from "./ProductInfo";

function open(code: string) {
  const router = createMemoryRouter([
    { path: "/products/:code", element: <ProductInfo /> }, { path: "/requests/new", element: <p>all products</p> },
  ], { initialEntries: [`/products/${code}`] });
  return Object.assign(render(<RouterProvider router={router} />).container, { went: () => router.state.location });
}
const start = () => screen.getAllByRole("link").at(-1)!;
const earns = { income: 52_000, loans: [{ monthly_repayment: 4_000 }] };

beforeEach(() => { Object.assign(mock, { catalog: structuredClone(DEFAULT_CATALOG), kyc: "verified", income: { data: earns }, offers: {} }); mock.opened.mockReset(); });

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

describe("a loan compared with the pay", () => {
  const amount = () => screen.getByLabelText("How much you want to borrow") as HTMLInputElement;

  it("judges nothing until the client says an amount, then takes it into the request", () => {
    const page = open("mortgage");
    expect(amount().value).toBe("");
    expect(page.textContent).not.toContain("Share of your pay");
    expect(page.textContent).toContain("Say how much, and see what part of your pay it takes.");
    fireEvent.change(amount(), { target: { value: "2 000 000" } });
    expect(page.textContent).toContain("Share of your pay for loans 36%Within 50% of your pay");
    expect(page.textContent).toContain("About Rs 14,502 a month for this loan, on top of what you repay now. We used 6.15% as an example rate.");
    expect(page.textContent).not.toMatch(/52,000|4,000/);   // what they earn and repay isn't written out
    fireEvent.change(screen.getByLabelText(/^Over/), { target: { value: "120" } });
    expect(page.textContent).toContain("Share of your pay for loans 51%More than 50% of your pay");
    expect(page.textContent).toContain("A longer loan costs more in total.");
    fireEvent.click(start());
    expect(page.went()).toMatchObject({ pathname: "/requests/new", search: "?type=mortgage", state: { amount: 2_000_000, termMonths: 120 } });
  });

  it("asks for the pay when we don't know it, and checks only loans that repay from a salary", () => {
    mock.income = { data: { income: null, loans: [] } };
    expect(open("leasing").textContent).toContain("Add my pay");
    expect(screen.getByRole("link", { name: "Add my pay" }).getAttribute("href")).toBe("/profile/pay");
    for (const code of ["fixed_deposit", "credit_card", "equities", "sme_loan"]) expect(open(code).textContent, code).not.toContain("How it compares with your pay");
  });
});

describe("opened from an offer", () => {
  const CAR = { id: "7b1d9f5e-0000-4000-8000-000000000001", category: "vehicle", product: "leasing", title: "A car, new or used", text: "Say which car.", amount: 800_000, term: 60 };

  it("shows the offer first, counts it, and starts the request from its example", () => {
    mock.offers = { data: { categories: [], posts: [CAR] } };
    const page = open(`leasing?offer=${CAR.id}`);
    expect(page.querySelector("h1")!.textContent).toBe("A car, new or used");
    expect(page.textContent).toContain("Share of your pay for loans 40%Within 40% of your pay");
    expect(mock.opened.mock.calls).toEqual([[CAR.id, "opened"]]);
    expect(screen.getByRole("link", { name: "Offers" }).getAttribute("href")).toBe("/offers");
    fireEvent.click(start());
    expect(page.went().state).toEqual({ postId: CAR.id, amount: 800_000, termMonths: 60 });
  });

  it("plays its video with the phone's own controls", () => {
    const media = "https://media.ficium.net/offers/x";
    mock.offers = { data: { categories: [], posts: [{ ...CAR, image: `${media}.webp`, video: `${media}.mp4`, alt: "A red car on a coast road" }] } };
    const video = open(`leasing?offer=${CAR.id}`).querySelector("video")!;
    expect([video.controls, video.src, video.poster, video.getAttribute("aria-label")]).toEqual([true, `${media}.mp4`, `${media}.webp`, "A red car on a coast road"]);
  });

  it("one that has ended, or of another product, leaves the product to ask for", () => {
    for (const posts of [[], [{ ...CAR, product: "mortgage" }]]) {
      mock.offers = { data: { categories: [], posts } };
      const page = open(`leasing?offer=${CAR.id}`);
      expect(page.querySelector("h1")!.textContent).toBe("Vehicle Loan");
      page.remove();
    }
    expect(mock.opened).not.toHaveBeenCalled();
  });
});
