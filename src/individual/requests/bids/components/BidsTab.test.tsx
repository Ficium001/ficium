import { useState } from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { BidsTab } from "./BidsTab";
import type { BidSort } from "../lib/bidFacts";
import type { Bid, RequestDetail } from "@/individual/requests/api/requests";

const bid = (id: string, rate: number, over: Partial<Bid> = {}): Bid => ({
  id, requestId: "r", bankId: id, institutionName: `Bank ${id}`, rate, rateType: "fixed",
  amountOffered: 1_000_000, currency: "MUR", termMonths: 60, terms: {}, acceptBy: null, conditions: {}, conditionsText: null, status: "submitted",
  submittedAt: `2026-12-20T0${id.charCodeAt(0) - 64}:00:00Z`, createdAt: "", source: "institution",
  benefits: [], allocations: [], institutionDisclosure: "named", identityShared: false, ...over,
});
const request = (over: Partial<RequestDetail> = {}): RequestDetail => ({
  id: "r", productType: "personal_loan", amount: 1_000_000, currency: "MUR", homeRate: 1, purpose: "", preferredTermMonths: 60, maxRate: null,
  decisionDeadline: null, anonymizedBrief: "", status: "open", createdAt: "", allocations: null, namedBidderConsent: false, sharedOnPosting: [], acceptance: null, banks: { can_let_in: true, left_out: [] }, ...over,
});

function show(bids: Bid[], over: Partial<RequestDetail> = {}, onAccept = vi.fn(async (): Promise<string | null> => null)) {
  function Page() {
    const [sort, setSort] = useState<BidSort>("received");
    return <BidsTab bids={bids} request={request(over)} sort={sort} onSort={setSort} onAccept={onAccept} />;
  }
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter><Page /></MemoryRouter></QueryClientProvider>);
  return { onAccept, container };
}
const banks = () => screen.getAllByRole("columnheader").map((h) => h.textContent!.match(/Bank \w/)?.[0]).filter(Boolean);
const LOANS = [bid("A", 0.08), bid("B", 0.065), bid("C", 0.07)];

afterEach(() => { vi.unstubAllGlobals(); });

describe("BidsTab", () => {
  it("recommends nothing: no best tag, no ranking, and it says the choice is the client's", () => {
    const { container } = show(LOANS);
    expect(container.textContent).toMatch(/The choice is yours. Ficium doesn't recommend one/);
    expect(container.textContent).not.toMatch(/\bbest\b|winner|#\d/i);
  });

  it("keeps the order offers arrived until the client sorts", () => {
    show(LOANS);
    expect(banks()).toEqual(["Bank A", "Bank B", "Bank C"]);
    fireEvent.click(screen.getByRole("button", { name: "Lowest rate" }));
    expect(banks()).toEqual(["Bank B", "Bank C", "Bank A"]);
    expect(screen.getByRole("button", { name: "Lowest rate" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("offers deposits the highest rate, not the lowest", () => {
    show([bid("A", 0.03), bid("B", 0.045)], { productType: "fixed_deposit" });
    expect(screen.queryByRole("button", { name: "Lowest rate" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Highest rate" }));
    expect(banks()).toEqual(["Bank B", "Bank A"]);
  });

  it("gives investments no sort at all", () => {
    show([bid("A", 0.05), bid("B", 0.09)], { productType: "equities" });
    expect(screen.queryByText("Sort by what matters to you")).toBeNull();
    expect(screen.queryByText(/Highest|Lowest/)).toBeNull();
  });

  it("accepts only after the client confirms the bank they chose", async () => {
    const { onAccept } = show(LOANS);
    fireEvent.click(screen.getByRole("button", { name: "Accept the offer from Bank C" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toMatch(/Accept the offer from Bank C\?/);
    expect(dialog.textContent).toMatch(/7\.00%/);
    expect(dialog.textContent).toMatch(/It can still say no/);
    expect(dialog.textContent).toMatch(/Your other offers wait/);
    for (const item of ["Name", "Phone", "Email", "Address", "Date of birth", "ID number"]) expect(within(dialog).getByText(item)).toBeInTheDocument();
    expect(onAccept).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Go back" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onAccept).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Accept the offer from Bank C" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept and share my details" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onAccept).toHaveBeenCalledExactlyOnceWith(LOANS[2]);
  });

  it("keeps the dialog open and says what went wrong", async () => {
    show(LOANS, {}, vi.fn(async () => "This offer couldn't be accepted."));
    fireEvent.click(screen.getByRole("button", { name: "Accept the offer from Bank A" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept and share my details" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This offer couldn't be accepted.");
  });

  it("shows the bank's fees and conditions again before the client commits", () => {
    show([bid("A", 0.07, { conditionsText: "Salary transfer", terms: { late_charges: "2% a month", quote: {
      pricing: "instalment_loan", upfront_fees: 10_000, monthly_fees: 0, apr: 0.0742, fees: [{ label: "Processing fee", when: "upfront", amount: 10_000 }] } } })]);
    fireEvent.click(screen.getByRole("button", { name: "Accept the offer from Bank A" }));
    const text = screen.getByRole("alertdialog").textContent!;
    for (const fact of ["7.42%", "Processing fee: MUR 10,000", "2% a month", "Salary transfer"]) expect(text).toContain(fact);
  });

  it("repeats a lower amount and the bank's reason before the client commits", () => {
    show([bid("A", 0.07, { amountOffered: 600_000, conditions: { counter_reason: "The most we can lend on your income." } })]);
    fireEvent.click(screen.getByRole("button", { name: "Accept the offer from Bank A" }));
    expect(screen.getByRole("alertdialog").textContent).toMatch(/MUR 600,000MUR 400,000 less than you askedThe most we can lend on your income\./);
  });

  it("after bidding closes, says until when an offer can be accepted and ends each one on its own date", () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString(), past = new Date(Date.now() - 60_000).toISOString();
    const { container } = show([bid("A", 0.08, { acceptBy: past }), bid("B", 0.07, { acceptBy: soon })], { decisionDeadline: past });
    expect(container.textContent).toMatch(/Bidding has closed. You can accept an offer until/);
    expect(banks()).toEqual(["Bank B", "Bank A"]);
    expect(screen.queryByRole("button", { name: "Accept the offer from Bank A" })).toBeNull();
    expect(screen.getByRole("button", { name: "Accept the offer from Bank B" })).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
  });

  it("shows the same facts one by one", () => {
    show(LOANS);
    fireEvent.click(screen.getByRole("button", { name: "One by one" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByText("Monthly payment")).toHaveLength(3);
  });

  it.each(["expired", "closed"] as const)("once %s, shows the offers without Accept and doesn't claim there were none", (status) => {
    const { container } = show(LOANS, { status });
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
    expect(container.textContent).toMatch(/can no longer be accepted/);
    expect(container.textContent).not.toMatch(/No bids received|without any offers/);
    // The server relists only expired or declined requests.
    expect(screen.queryByRole("button", { name: "Relist this request" }) !== null).toBe(status === "expired");
  });

  it("after acceptance, points to Progress instead of saying no offers were received", () => {
    const { container } = show([], { status: "accepted" });
    expect(container.textContent).toMatch(/You accepted an offer/);
    expect(container.textContent).not.toMatch(/No offers were received|Relist/);
  });

  it("relists with the action in the body, where the API reads it, and shows a refusal", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ ok: false, error: "This request has already been relisted" }), { status: 409 }));
    vi.stubGlobal("fetch", fetchSpy);
    show(LOANS, { status: "expired" });
    fireEvent.click(screen.getByRole("button", { name: "Relist this request" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This request has already been relisted");
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1].body))).toEqual({ action: "relist", requestId: "r" });
  });
});
