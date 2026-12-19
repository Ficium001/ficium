import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("../../dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: { kycStatus: "verified" }, isLoading: false }) }));
vi.mock("@/shared/lib/intelligence", () => ({ useIntelligence: () => ({ getRates: () => null }) }));
vi.mock("../../../shared/ui", async (o) => ({ ...(await o<object>()), BottomNav: () => null }));
vi.mock("../api/draft", async (o) => ({ ...(await o<object>()), loadDraft: vi.fn().mockResolvedValue(null), saveDraft: vi.fn().mockResolvedValue(true), deleteDraft: vi.fn() }));
vi.mock("../api/requests", async (o) => ({ ...(await o<object>()), createRequest: vi.fn() }));
vi.mock("@/individual/couple/api/couple", () => ({ createInvitation: vi.fn() }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/supabase", async (o) => ({ ...(await o<object>()), supabase: { rpc } }));

import NewRequest from "./NewRequest";

async function open(path: string) {
  const router = createMemoryRouter([{ path: "/requests/new", element: <NewRequest /> }], { initialEntries: [path] });
  render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
}
const tap = async (name: string | RegExp) => {
  const el = (await screen.findAllByText(name)).map(e => e.closest("button")!).find(Boolean)!;
  await act(async () => { fireEvent.click(el); await new Promise(r => setTimeout(r, 250)); });
};

describe("home loan flow", () => {
  it("walks through without crashing (built-in catalogue when the server has none)", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "not there" } });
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
    rpc.mockResolvedValue({ data: c, error: null });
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

  it("hides a product the admin switched off", async () => {
    const { DEFAULT_CATALOG } = await import("../catalog/defaults");
    const c = structuredClone(DEFAULT_CATALOG);
    c.products.find(p => p.code === "leasing")!.active = false;
    rpc.mockResolvedValue({ data: c, error: null });
    await open("/requests/new");
    await screen.findByText("Home Loan");
    expect(screen.queryByText("Vehicle Loan")).toBeNull();
  });
});
