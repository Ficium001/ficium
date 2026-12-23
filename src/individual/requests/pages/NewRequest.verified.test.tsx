import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const kyc = vi.hoisted(() => ({ status: "pending" }));
vi.mock("../../dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: { kycStatus: kyc.status }, isLoading: false }) }));
vi.mock("@/shared/lib/intelligence", () => ({ useIntelligence: () => ({ getRates: () => null }) }));
vi.mock("../../../shared/ui", async (o) => ({ ...(await o<object>()), BottomNav: () => null }));
vi.mock("../api/draft", async (o) => ({ ...(await o<object>()), loadDraft: vi.fn().mockResolvedValue(null), saveDraft: vi.fn().mockResolvedValue(true), deleteDraft: vi.fn() }));
vi.mock("@/shared/lib/supabase", async (o) => ({ ...(await o<object>()), supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "not there" } }) } }));
import NewRequest from "./NewRequest";

describe("a client who is not verified cannot start a request", () => {
  it.each([["pending", "check"], ["rejected", "check"], ["pending_review", "review"], ["under_review", "review"]])("%s goes to the ID %s page", async (status, page) => {
    kyc.status = status;
    const router = createMemoryRouter([
      { path: "/requests/new", element: <NewRequest /> },
      { path: "/onboarding/kyc", element: <p>check</p> },
      { path: "/onboarding/kyc-pending", element: <p>review</p> },
    ], { initialEntries: ["/requests/new"] });
    render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
    expect(await screen.findByText(page)).toBeTruthy();
  });
});
