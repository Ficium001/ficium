import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const s = vi.hoisted(() => ({ user: { id: "me" } as object | null, kyc: "verified", income: { current: true, income: 65000, work: "employed", income_currency: "MUR", income_amount: 65000, years: 3, loans: [], confirmed_at: null }, product: "mortgage", respond: vi.fn() }));
vi.mock("@/features/auth/context/AuthContext", () => ({ useAuth: () => ({ user: s.user, isLoading: false }) }));
vi.mock("@/individual/dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: { kycStatus: s.kyc } }) }));
vi.mock("@/individual/requests/income/income", async (o) => ({ ...(await o<object>()), useIncome: (on: boolean) => ({ data: on ? s.income : undefined, refetch: vi.fn() }) }));
vi.mock("@/individual/couple/api/couple", async (o) => ({ ...(await o<object>()), respondToInvitation: s.respond,
  previewInvitation: async () => ({ ok: true, data: { status: "pending", expiresAt: "2099-01-01", proposedRole: "co_applicant", inviterFirstName: "Asha", request: { productType: s.product, amount: 5000000, currency: "MUR", purpose: null } } }) }));
import InvitePage from "./InvitePage";

const open = async () => {
  const router = createMemoryRouter([{ path: "/invite/:token", element: <InvitePage /> }, { path: "*", element: null }], { initialEntries: ["/invite/t"] });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByText(/Asha invited you/);
};
beforeEach(() => { Object.assign(s, { user: { id: "me" }, kyc: "verified", product: "mortgage", income: { ...s.income, current: true } }); s.respond.mockReset().mockResolvedValue({ ok: true, data: {} }); });

describe("the partner's answer", () => {
  it("cannot say yes before agreeing to what is shared", async () => {
    await open();
    const yes = screen.getByText("Agree and join").closest("button")!;
    expect(yes.disabled).toBe(true);
    expect(screen.getByText(/the bank can ask either of you for all of it/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("checkbox")); });
    await act(async () => { fireEvent.click(yes); });
    expect(s.respond).toHaveBeenCalledWith("t", "accept");
  });
  it("checks the ID first, and the income for a loan", async () => {
    s.kyc = "pending"; await open();
    expect(screen.getByText("Check my ID").getAttribute("href")).toBe("/onboarding/kyc");
    expect(screen.queryByText("Agree and join")).toBeNull();
  });
  it("asks for the income of a loan only", async () => {
    s.income = { ...s.income, current: false }; await open();
    expect(screen.getByText("Is this still right?")).toBeTruthy();
    expect(screen.queryByText("Agree and join")).toBeNull();
  });
  it("needs no income for a deposit", async () => {
    s.income = { ...s.income, current: false }; s.product = "fixed_deposit"; await open();
    expect(screen.getByText("Agree and join")).toBeTruthy();
  });
  it("can say no at any step", async () => {
    s.kyc = "pending"; await open();
    await act(async () => { fireEvent.click(screen.getByText("No, decline")); });
    expect(s.respond).toHaveBeenCalledWith("t", "decline");
  });
});
