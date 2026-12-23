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

const settings = vi.hoisted(() => ({ value: null as object | null }));
vi.mock("@/shared/settings/appSettings", async (o) => {
  const real = await o<typeof import("@/shared/settings/appSettings")>();
  return { ...real, useAppSettings: () => settings.value ?? real.APP_SETTING_DEFAULTS };
});

import NewRequest from "./NewRequest";
import { createRequest } from "../api/requests";

async function open(path: string) {
  const router = createMemoryRouter([{ path: "/requests/new", element: <NewRequest /> }], { initialEntries: [path] });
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
      rpc.mockResolvedValue({ data: null, error: { message: "not there" } });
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
