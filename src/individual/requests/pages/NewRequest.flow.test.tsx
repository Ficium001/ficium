import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";

vi.mock("../../dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: { kycStatus: "verified" }, isLoading: false }) }));
vi.mock("@/shared/lib/intelligence", () => ({ useIntelligence: () => ({ getRates: () => null }) }));
vi.mock("../../../shared/ui", async (o) => ({ ...(await o<object>()), BottomNav: () => null }));
vi.mock("../api/draft", async (o) => ({ ...(await o<object>()), loadDraft: vi.fn().mockResolvedValue(null), saveDraft: vi.fn().mockResolvedValue(true), deleteDraft: vi.fn() }));
vi.mock("../api/requests", async (o) => ({ ...(await o<object>()), createRequest: vi.fn() }));
vi.mock("@/individual/couple/api/couple", () => ({ createInvitation: vi.fn() }));

import NewRequest from "./NewRequest";

async function open(path: string) {
  const router = createMemoryRouter([{ path: "/requests/new", element: <NewRequest /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  await act(async () => { await new Promise(r => setTimeout(r, 50)); });
}
const tap = async (name: string | RegExp) => {
  const el = (await screen.findAllByText(name)).map(e => e.closest("button")!).find(Boolean)!;
  await act(async () => { fireEvent.click(el); await new Promise(r => setTimeout(r, 250)); });
};

describe("home loan flow", () => {
  it("walks through without crashing", async () => {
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
});
