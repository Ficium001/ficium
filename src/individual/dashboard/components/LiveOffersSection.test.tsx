import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { mapApiBid, type RequestSummary } from "@/individual/requests/api/requests";

const hooks = vi.hoisted(() => ({ requests: [] as unknown[], bids: {} as Record<string, unknown[]> }));
vi.mock("@/individual/requests/hooks/useRequests", () => ({
  useMyRequests: () => ({ data: hooks.requests, isLoading: false }),
  useMyOpenRequestBids: () => ({ data: hooks.bids, isLoading: false }),
}));
import { LiveOffersSection } from "./LiveOffersSection";

/** As the API sends it: rates are fractions (contract v1: 0.0725 means 7.25%). */
const api = (id: string, rate: number, at: string) => mapApiBid({
  id, request_id: "r", institution_id: id, institution_name: `Bank ${id}`, rate, rate_type: "fixed",
  amount_offered: 1_000_000, term_months: 60, submitted_at: at, benefits: [], allocations: [], conditions: {},
});
const show = (productType: string, bids: ReturnType<typeof api>[]) => {
  hooks.requests = [{ id: "r", productType, amount: 1_000_000, status: "open", createdAt: "", bidCount: bids.length, rateRange: null } satisfies RequestSummary];
  hooks.bids = { r: bids };
  return render(<MemoryRouter><LiveOffersSection /></MemoryRouter>).container.textContent!;
};

describe("LiveOffersSection", () => {
  const bids = [api("B", 0.065, "2026-12-20T09:00:00Z"), api("A", 0.0725, "2026-12-20T08:00:00Z")];

  it("shows fractions as percentages, with the real monthly payment", () => {
    const text = show("personal_loan", bids);
    expect(text).toContain("7.25%");
    expect(text).toContain("MUR 19,919 a month");
    expect(text).not.toContain("0.07%");
  });

  it("treats every bank the same, in the order they came", () => {
    const text = show("personal_loan", bids);
    expect(text).not.toMatch(/\bbest\b/i);
    expect(screen.getAllByRole("button", { name: /^View Bank/ }).map((b) => b.getAttribute("aria-label")))
      .toEqual(["View Bank A offer at 7.25%", "View Bank B offer at 6.50%"]);
  });

  it("gives a deposit no monthly payment", () => {
    expect(show("fixed_deposit", bids)).not.toContain("a month");
  });
});
