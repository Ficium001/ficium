import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: { kycStatus: "verified" }, isLoading: false }) }));
vi.mock("../../../shared/ui", async (o) => ({ ...(await o<object>()), BottomNav: () => null }));
vi.mock("../api/draft", async (o) => ({ ...(await o<object>()), loadDraft: vi.fn().mockResolvedValue(null), saveDraft: vi.fn().mockResolvedValue(true), deleteDraft: vi.fn() }));
vi.mock("../api/requests", async (o) => ({ ...(await o<object>()), createRequest: vi.fn() }));
vi.mock("@/individual/couple/api/couple", () => ({ createInvitation: vi.fn() }));
const get = vi.hoisted(() => vi.fn()); const post = vi.hoisted(() => vi.fn());
const income = vi.hoisted(() => ({ value: {} as object }));
const banks = vi.hoisted(() => ({ value: { on: false, min_left: 3, banks: [] as { id: string; name: string; left_out: boolean }[] } }));
vi.mock("@/shared/lib/api", async (o) => ({ ...(await o<object>()), api: {
  get: (path: string) => (path === "/income" ? Promise.resolve({ data: income.value, error: null })
    : path.startsWith("/bank-choices") ? Promise.resolve({ data: banks.value, error: null }) : get(path)), post,
} }));
const told = { work: "employed", income: 45000, income_currency: "MUR", income_amount: 45000, years: 3, confirmed_at: "2026-12-28T08:00:00Z", current: true,
  loans: [{ loan_type: "personal", bank_name: "Blue Bay Bank", outstanding_amount: 90000, monthly_repayment: 5000, remaining_months: 18 }] };
const sent = { kyc_verified: true, employment_status: "employed", years_employed: 3, gross_monthly_income: 45000, income_basis: "told", income_verified: false,
  existing_monthly_repayment: 5000, dsr_current_pct: 11.1, dsr_post_pct: 32.3, dsr_example_rate: 0.09, age: 30, net_worth: 2345678, health_score: 71,
  loan_breakdown: [{ type: "personal", outstanding: 90000, monthly: 5000, bank: "Blue Bay Bank" }], something_new: "x" };
beforeEach(() => { income.value = told; post.mockReset(); post.mockResolvedValue({ data: sent, error: null }); });

const settings = vi.hoisted(() => ({ value: null as object | null }));
vi.mock("@/shared/settings/appSettings", async (o) => {
  const real = await o<typeof import("@/shared/settings/appSettings")>();
  return { ...real, useAppSettings: () => settings.value ?? real.APP_SETTING_DEFAULTS };
});

vi.mock("@/individual/couple/api/couple", async (o) => ({ ...(await o<object>()), createInvitation: vi.fn() }));
import NewRequest from "./NewRequest";
import { createRequest } from "../api/requests";
import type { Start } from "../lib/start";
import { createInvitation } from "@/individual/couple/api/couple";

async function open(path: string, state?: Start) {
  const [pathname, search] = path.split("?");
  const router = createMemoryRouter([{ path: "/requests/new", element: <NewRequest /> }], { initialEntries: [{ pathname, search: search && `?${search}`, state }] });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
}
const tap = async (name: string | RegExp) => {
  const el = (await screen.findAllByText(name)).map(e => e.closest("button")!).find(Boolean)!;
  await act(async () => { fireEvent.click(el); await new Promise(r => setTimeout(r, 250)); });
};

describe("items visible from posting", () => {
  it("asks for agreement before posting and sends it", async () => {
    const { mergeAppSettings } = await import("@/shared/settings/appSettings");
    settings.value = mergeAppSettings({ "client_info.full_name": "posted", "client_info.phone": "posted", "client_info.document_number": "accepted" });
    try {
      get.mockResolvedValue({ data: null, error: { message: "not there" } });
      vi.mocked(createRequest).mockResolvedValue({ ok: true, requestId: "r1" });
      await open("/requests/new?type=mortgage");
      expect(screen.getByText("Providers see your name and phone")).toBeTruthy();
      await tap("Purchase"); await tap("House"); await tap(/Continue/);
      fireEvent.change(await screen.findByPlaceholderText(/Flic en Flac/), { target: { value: "Moka" } });
      await tap(/Continue/);
      fireEvent.change(await screen.findByLabelText("Property price"), { target: { value: "6000000" } });
      await tap("20%"); await tap(/Continue/);
      await screen.findByText("Over how many years?"); await tap(/Continue/);
      const post = (await screen.findByText("Post request")).closest("button")!;
      expect(screen.queryByText("Who can see this request")).toBeNull();   // off: as before
      expect(post.disabled).toBe(true);
      expect(screen.queryByText(/Your identity stays private/)).toBeNull();
      expect(screen.getByText(/I agree that providers see my name and phone on this request/)).toBeTruthy();
      expect(screen.getByText(/gets your email, address and date of birth once/)).toBeTruthy();
      fireEvent.click(screen.getByRole("checkbox"));
      expect(post.disabled).toBe(false);
      await tap("Post request");
      expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ shareOnPosting: ["full_name", "phone"], namedBidderConsent: false }));
    } finally { settings.value = null; }
  });
});

describe("who can see it", () => {
  it("leaves a bank out of this request, and holds the post while too few would see it", async () => {
    banks.value = { on: true, min_left: 3, banks: ["Blue Bay Bank", "Harbour Bank", "Lagoon Credit", "Reef Finance"].map((name, i) => ({ id: `b${i}`, name, left_out: i < 2 })) };
    try {
      get.mockResolvedValue({ data: null, error: { message: "not there" } });
      vi.mocked(createRequest).mockReset(); vi.mocked(createRequest).mockResolvedValue({ ok: true, requestId: "r1" });
      await open("/requests/new?type=mortgage");
      await tap("Purchase"); await tap("House"); await tap(/Continue/);
      fireEvent.change(await screen.findByPlaceholderText(/Flic en Flac/), { target: { value: "Moka" } });
      await tap(/Continue/);
      fireEvent.change(await screen.findByLabelText("Property price"), { target: { value: "6000000" } });
      await tap("20%"); await tap(/Continue/);
      await screen.findByText("Over how many years?"); await tap(/Continue/);
      const post = (await screen.findByText("Post request")).closest("button")!;
      expect(screen.getByText("2 of 4 banks. Not Blue Bay Bank and Harbour Bank.")).toBeTruthy();
      expect(post.disabled).toBe(true);
      fireEvent.click(screen.getByRole("checkbox", { name: "Harbour Bank" }));
      expect(post.disabled).toBe(false);
      await tap("Post request");
      expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ excludedBanks: ["b0"] }));
    } finally { banks.value = { on: false, min_left: 3, banks: [] }; }
  });
});

describe("from one of Ficium's offers", () => {
  it("starts with the amount and time chosen there, and the request says which offer it was", async () => {
    get.mockResolvedValue({ data: null, error: { message: "not there" } });
    vi.mocked(createRequest).mockReset().mockResolvedValue({ ok: true, requestId: "r1" });
    const postId = "7b1d9f5e-0000-4000-8000-000000000001";
    await open("/requests/new?type=mortgage", { postId, amount: 2_000_000, termMonths: 180 });
    await tap("Purchase"); await tap("House"); await tap(/Continue/);
    fireEvent.change(await screen.findByPlaceholderText(/Flic en Flac/), { target: { value: "Moka" } });
    await tap(/Continue/);
    fireEvent.change(await screen.findByLabelText("Property price"), { target: { value: "2500000" } });
    expect((screen.getByLabelText("Your own contribution", { selector: "input[type=text]" }) as HTMLInputElement).value).toBe("500,000");
    await tap(/Continue/);
    await screen.findByText("15y"); await tap(/Continue/);
    await tap("Post request");
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ postId, amount: 2_000_000, currency: "MUR", preferredTermMonths: 180, productType: "mortgage" }));
    // Nothing banks read says so.
    const { postId: _own, ...rest } = vi.mocked(createRequest).mock.calls[0][0];
    expect(JSON.stringify(rest)).not.toContain(postId);
  });
});

describe("home loan flow", () => {
  it("walks through without crashing (built-in catalogue when the server has none)", async () => {
    get.mockResolvedValue({ data: null, error: { message: "not there" } });
    await open("/requests/new?type=mortgage");
    await screen.findByText("What do you want to do?");
    await tap("Purchase"); await tap("House");
    await tap(/Continue/);
    await screen.findByText("Where is the property?");
    fireEvent.change(screen.getByPlaceholderText(/Flic en Flac/), { target: { value: "Moka" } });
    await tap(/Continue/);
    await screen.findByLabelText("Property price");
    fireEvent.change(screen.getByLabelText("Property price"), { target: { value: "6000000" } });
    await tap("20%");
    await tap(/Continue/);
    await screen.findByText("Over how many years?");
    await tap(/Continue/);
    expect(await screen.findByText(/Ready to post/i)).toBeTruthy();
  });

  it("follows the admin catalogue: a renamed question and a new one", async () => {
    const { DEFAULT_CATALOG } = await import("../catalog/defaults");
    const c = structuredClone(DEFAULT_CATALOG);
    const home = c.products.find(p => p.code === "mortgage")!;
    home.questions[1] = { ...home.questions[1], question: "Which town is the property in?" };
    home.questions.push({ key: "first_home", question: "Is this your first home?", type: "select", options: ["Yes", "No"], required: true });
    get.mockResolvedValue({ data: c, error: null });
    await open("/requests/new?type=mortgage");
    await tap("Purchase"); await tap("House"); await tap(/Continue/);
    expect(await screen.findByText("Which town is the property in?")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Flic en Flac/), { target: { value: "Moka" } });
    await tap(/Continue/);
    fireEvent.change(await screen.findByLabelText("Property price"), { target: { value: "6000000" } });
    await tap(/Continue/);
    await screen.findByText("Over how many years?"); await tap(/Continue/);
    expect(await screen.findByText("Is this your first home?")).toBeTruthy();
  });

  it("an education loan reaches banks as a personal loan that says what it is for", async () => {
    get.mockResolvedValue({ data: null, error: { message: "not there" } });
    vi.mocked(createRequest).mockReset().mockResolvedValue({ ok: true, requestId: "r1" });
    await open("/requests/new?type=education_loan");
    await tap(/Continue/); await tap("University fees"); await tap("Abroad"); await tap(/Continue/); await tap("No rush");
    await screen.findByText("What banks will see");
    await tap("Post request");
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ productType: "personal_loan",
      productAnswers: { purpose: "University fees", study_place: "Abroad", urgency: "No rush" } }));
  });

  it("a deposit starts in rupees, can be asked in dollars, and is sent in them", async () => {
    const { DEFAULT_CATALOG } = await import("../catalog/defaults");
    get.mockResolvedValue({ data: { ...DEFAULT_CATALOG, fx: { USD: 50, EUR: 55 } }, error: null });
    vi.mocked(createRequest).mockReset().mockResolvedValue({ ok: true, requestId: "r1" });
    await open("/requests/new?type=fixed_deposit");
    const ccy = await screen.findByLabelText<HTMLSelectElement>("Currency");
    expect(ccy.value).toBe("MUR");
    expect([...ccy.options].map((o) => o.value)).toEqual(["MUR", "USD", "EUR"]);
    await act(async () => { fireEvent.change(ccy, { target: { value: "USD" } }); });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10,000" } });
    await tap(/Continue/); await tap("Yearly");
    expect(screen.queryByText("9 months")).toBeNull();
    await tap("36 months"); await tap("No — fixed term");
    await screen.findByText("Post request");
    expect(document.body.textContent).toMatch(/10,000/);
    await tap("Post request");
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ productType: "fixed_deposit", amount: 10_000, currency: "USD", preferredTermMonths: 36,
      productAnswers: { interest_payment: "Yearly", term_preference: "36 months", withdrawal: "No — fixed term" } }));
  });

  it("a joint request waits for the partner, and is not posted without their email", async () => {
    get.mockResolvedValue({ data: null, error: { message: "not there" } });
    vi.mocked(createRequest).mockReset().mockResolvedValue({ ok: true, requestId: "r1" });
    vi.mocked(createInvitation).mockReset().mockResolvedValue({ ok: true, data: { invitationId: "i1" } });
    await open("/requests/new?type=fixed_deposit");
    fireEvent.change(await screen.findByLabelText("Amount"), { target: { value: "10,000" } });
    await tap(/Continue/); await tap("At maturity"); await tap("12 months"); await tap("No — fixed term");
    await screen.findByText("Post request");
    await tap("Make this a joint request");
    await tap("Post request");
    expect(createRequest).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter your partner's email address/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Partner's email"), { target: { value: " dev@example.mu " } });
    await tap("Post request");
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ joint: true }));
    expect(createInvitation).toHaveBeenCalledWith({ requestId: "r1", invitedEmail: "dev@example.mu" });
    expect(screen.getByText(/Banks see your request once they agree/)).toBeTruthy();
  });

  it("the list opens each product's own page, with no average on it", async () => {
    get.mockResolvedValue({ data: null, error: { message: "not there" } });
    await open("/requests/new");
    const link = (await screen.findByText("Personal Loan")).closest("a")!;
    expect(link.getAttribute("href")).toBe("/products/personal_loan");
    expect(document.body.textContent).not.toMatch(/% avg/);
  });

  it("hides a product the admin switched off", async () => {
    const { DEFAULT_CATALOG } = await import("../catalog/defaults");
    const c = structuredClone(DEFAULT_CATALOG);
    c.products.find(p => p.code === "leasing")!.active = false;
    get.mockResolvedValue({ data: c, error: null });
    await open("/requests/new");
    await screen.findByText("Home Loan");
    expect(screen.queryByText("Vehicle Loan")).toBeNull();
  });
});

describe("income before a loan request", () => {
  const toReview = async (type: string) => {
    get.mockResolvedValue({ data: null, error: { message: "not there" } });
    vi.mocked(createRequest).mockReset().mockResolvedValue({ ok: true, requestId: "r1" });
    await open(`/requests/new?type=${type}`);
    await tap(/Continue/); await tap(/Continue/); // amount, term
    fireEvent.change(await screen.findByPlaceholderText(/Debt consolidation/), { target: { value: "A roof" } });
    await tap(/Continue/); await tap("No rush");
  };
  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  const answers = () => post.mockImplementation((path: string) => Promise.resolve({ data: path === "/income" ? told : sent, error: null }));

  it("only confirms the income and debts already in the profile, then shows everything banks get", async () => {
    income.value = { ...told, current: false };
    await toReview("personal_loan");
    await screen.findByText("Is this still right?");
    expect(screen.queryByText("Post request")).toBeNull();
    for (const fact of ["Employed", "Rs 45,000 a month", "Personal loan, Blue Bay Bank", "Rs 5,000 a month", "Rs 90,000 left to pay"]) expect(screen.getByText(fact), fact).toBeTruthy();
    answers();
    await tap("Yes, still right");
    expect(post).toHaveBeenCalledWith("/income", { work: "employed", income: 45000, currency: "MUR", years: 3 }); // debts untouched
    await screen.findByText("What banks will see");
    for (const fact of ["Employed, 3 years", "Rs 45,000 a month, as you told us", "Rs 5,000 a month, 11% of your pay", "About 32% of your pay, at 9% as an example",
      "A range only, never the exact figure", "Health 71", "30", "Checked by Ficium", "Something new"]) expect(screen.getByText(fact), fact).toBeTruthy();
    expect(screen.getByText(/Blue Bay Bank, Rs 90,000 left/)).toBeTruthy();
    await tap("Post request");
    expect(createRequest).toHaveBeenCalled();
  });

  it("a debt that is paid off can be taken out, and another keeps what we know about it", async () => {
    income.value = { ...told, current: false, loans: [...told.loans, { loan_type: "credit_card", bank_name: "Coral Bank", outstanding_amount: 20000, monthly_repayment: 2000, remaining_months: null }] };
    await toReview("personal_loan");
    await tap("Something changed");
    expect(screen.getByText("37%")).toBeTruthy(); // 7,000 now and 9,540 for this loan, out of 45,000
    fireEvent.click(screen.getByRole("button", { name: "Remove debt 2" }));
    expect(screen.getByText("32%")).toBeTruthy();
    answers();
    await tap(/Continue/);
    expect(post).toHaveBeenCalledWith("/income", { work: "employed", income: 45000, currency: "MUR", years: 3,
      loans: [{ loanType: "personal", bankName: "Blue Bay Bank", outstandingAmount: 90000, monthlyRepayment: 5000, remainingMonths: 18 }] });
  });

  it("somebody who skipped it in onboarding fills it in, and says it if they owe nothing", async () => {
    income.value = { work: null, income: null, income_currency: "MUR", income_amount: null, years: null, loans: [], confirmed_at: null, current: false };
    await toReview("personal_loan");
    await screen.findByText("What do you earn and owe?");
    const go = screen.getByRole<HTMLButtonElement>("button", { name: "Continue" });
    fireEvent.click(screen.getByLabelText("Employed"));
    fill("Monthly pay, before deductions", "45,000");
    expect(go.disabled).toBe(true); // debts not answered yet
    fireEvent.click(screen.getByLabelText("I have some"));
    expect(go.disabled).toBe(true); // nor filled in
    fireEvent.click(screen.getByLabelText("None"));
    answers();
    await tap(/Continue/);
    expect(post).toHaveBeenCalledWith("/income", { work: "employed", income: 45000, currency: "MUR", years: null, loans: [] });
  });

  it("a deposit is not asked for an income", async () => {
    const { needsIncome } = await import("../income/income");
    expect(["personal_loan", "mortgage", "leasing", "sme_loan", "business_loan", "credit_card", "overdraft"].every(needsIncome)).toBe(true);
    expect(["fixed_deposit", "savings_plan", "equities", "unit_trust"].some(needsIncome)).toBe(false);
  });
});

describe("a loan in the currency of the pay", () => {
  const open_ = async (path: string, currencyRule: "pay" | "pay_or_mur" = "pay") => {
    const { DEFAULT_CATALOG } = await import("../catalog/defaults");
    get.mockResolvedValue({ data: { ...DEFAULT_CATALOG, products: DEFAULT_CATALOG.products.map((p) => (p.currencyRule ? { ...p, currencyRule } : p)), fx: { USD: 47, EUR: 50, ZAR: 2.5 } }, error: null });
    vi.mocked(createRequest).mockReset().mockResolvedValue({ ok: true, requestId: "r1" });
    await open(path);
  };
  const euros = { ...told, income: 200000, income_currency: "EUR", income_amount: 4000 };
  const options = (label: string) => [...screen.getByLabelText<HTMLSelectElement>(label).options].map((o) => o.value);
  const choose = (label: string, value: string) => act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });

  it("somebody paid in rupees sees rupees, and one line for the others", async () => {
    await open_("/requests/new?type=personal_loan");
    await screen.findByText("Paid in another currency? You borrow in that one.");
    expect(screen.queryByLabelText("Currency")).toBeNull();
    expect(screen.queryByText(/exchange rate/)).toBeNull();
  });

  it("paid in euros: the loan is in euros and nothing else; paid in rand, which it doesn't take, in rupees with a warning", async () => {
    await open_("/requests/new?type=personal_loan");
    await tap("Paid in another currency? You borrow in that one.");
    expect(options("I am paid in")).toEqual(["MUR", "USD", "EUR", "ZAR"]);
    await choose("I am paid in", "EUR");
    expect(screen.queryByLabelText("Currency")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("6,000");
    await choose("I am paid in", "ZAR");
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("300,000");
    expect(screen.getByText(/You are paid in ZAR and would repay in MUR/)).toBeTruthy();
  });

  it("where rupees are allowed too: a warning when they pick them, and the pay is confirmed in euros", async () => {
    await open_("/requests/new?type=personal_loan", "pay_or_mur");
    await tap("Paid in another currency? You can borrow in it.");
    await choose("I am paid in", "EUR");
    expect(options("Currency")).toEqual(["MUR", "EUR"]);
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("6,000"); // 300,000 rupees
    expect(screen.queryByText(/exchange rate/)).toBeNull();
    await choose("Currency", "MUR");
    expect(screen.getByText(/You are paid in EUR and would repay in MUR/)).toBeTruthy();
    await choose("Currency", "EUR");
    await tap(/Continue/); await tap(/Continue/);
    fireEvent.change(await screen.findByPlaceholderText(/Debt consolidation/), { target: { value: "A roof" } });
    await tap(/Continue/); await tap("No rush");
    // The profile said rupees: the pay is asked again, in euros.
    expect((await screen.findByLabelText<HTMLSelectElement>("Paid in")).value).toBe("EUR");
    fireEvent.change(screen.getByLabelText("Monthly pay, before deductions"), { target: { value: "4000" } });
    post.mockImplementation((path: string) => Promise.resolve({ data: path === "/income" ? euros : { ...sent, gross_monthly_income: 200000, income_currency: "EUR", income_amount: 4000 }, error: null }));
    await tap(/Continue/);
    expect(post).toHaveBeenCalledWith("/income", expect.objectContaining({ income: 4000, currency: "EUR" }));
    await screen.findByText("What banks will see");
    expect(screen.getByText("EUR 4,000 a month, about Rs 200,000, as you told us")).toBeTruthy();
    await tap("Post request");
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ amount: 6000, currency: "EUR" }));
  });

  it("a price, a loan and a deposit in euros, for somebody whose profile says so", async () => {
    income.value = euros;
    await open_("/requests/new?type=leasing");
    await tap(/^Car$/); await tap(/^New$/); await tap(/Continue/);
    await screen.findByLabelText("I am paid in");
    fireEvent.change(screen.getByLabelText("Vehicle price"), { target: { value: "40000" } });
    await tap("20%");
    expect(screen.getByText(/^Price/).textContent).toBe("Price EUR 40,000 = financing EUR 32,000 + you EUR 8,000");
    await tap(/Continue/); await tap(/Continue/);
    await screen.findByText("What banks will see");
    expect(document.body.textContent).toContain("EUR 32,000");
    expect(document.body.textContent).not.toContain("MUR 40,000");
    await tap("Post request");
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({ amount: 32000, currency: "EUR", productAnswers: expect.objectContaining({ vehicle_value: "40000", deposit_amount: "8000" }) }));
  });

  it("when the pay turns out to be in rupees, the amount is worked out again, never read as rupees", async () => {
    income.value = euros;
    await open_("/requests/new?type=personal_loan");
    await screen.findByLabelText("I am paid in");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "10,000" } });
    await tap(/Continue/); await tap(/Continue/);
    fireEvent.change(await screen.findByPlaceholderText(/Debt consolidation/), { target: { value: "A roof" } });
    post.mockImplementation((path: string) => Promise.resolve({ data: path === "/income" ? told : { ...sent, income_currency: "EUR", income_amount: 4000 }, error: null }));
    await tap(/Continue/); await tap("No rush");
    await screen.findByText("What banks will see");
    await tap("Change");
    await choose("Paid in", "MUR");
    fireEvent.change(screen.getByLabelText("Monthly pay, before deductions"), { target: { value: "45000" } });
    await tap(/Continue/);
    expect(await screen.findByText("This is now in MUR. Check the amount.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("500,000");
  });
});
