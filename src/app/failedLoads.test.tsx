/** When the server can't answer, no screen may tell the client they have nothing. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import type { ComponentType } from "react";

const server = vi.hoisted(() => ({ up: false, calls: [] as string[] }));
vi.mock("@/shared/lib/apiClient", async (original) => ({
  ...(await original<object>()),
  apiFetch: async (path: string) => {
    server.calls.push(path);
    if (!server.up) return new Response("<html>Bad gateway</html>", { status: 502 });
    const data = /bids-bulk/.test(path) ? {} : /bids|requests$|notifications|vault/.test(path) ? [] : null;
    return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
  },
}));
vi.mock("@/features/auth/context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", email: "a@b.mu" }, role: "client", isLoading: false, signOut: vi.fn() }),
}));
vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
window.scrollTo = () => {};

const pages: [url: string, path: string, load: () => Promise<{ default: ComponentType }>, neverSay: RegExp[]][] = [
  ["/dashboard", "/dashboard", () => import("@/individual/dashboard/pages/Dashboard"), [/Finish your profile/, /Complete profile/, /Add finances/]],
  ["/requests", "/requests", () => import("@/individual/requests/pages/Requests"), [/No requests yet/, /No activity yet/]],
  ["/requests/7b1d9f5e-0000-4000-8000-000000000001", "/requests/:id", () => import("@/individual/requests/pages/RequestDetail"), [/not found/i, /Awaiting offers/]],
  ["/requests/new", "/requests/new", () => import("@/individual/requests/pages/NewRequest"), [/Not sure what fits/]],
  ["/alerts", "/alerts", () => import("@/individual/alerts/pages/Alerts"), [/No alerts yet/, /all caught up/]],
  ["/money", "/money", () => import("@/individual/money/pages/Money"), [/MUR 0/, /Nothing recorded yet/, /Your trend starts/]],
  ["/money?tab=accounts", "/money", () => import("@/individual/money/pages/Money"), [/MUR 0/, /No bank accounts yet/, /No investments yet/]],
  ["/money?tab=assets", "/money", () => import("@/individual/money/pages/Money"), [/MUR 0/, /What you own/]],
  ["/money?tab=health", "/money", () => import("@/individual/money/pages/Money"), [/Needs attention/, /No score yet/]],
  ["/vault", "/vault", () => import("@/individual/vault/pages/Vault"), [/Your vault is empty/]],
  ["/advisor/7b1d9f5e-0000-4000-8000-000000000001", "/advisor/:chatId?", () => import("@/individual/advisor/pages/Advisor"), [/Your chats will be here/, /isn't here any more/]],
  ["/profile", "/profile", () => import("@/individual/dashboard/pages/Profile"), [/Pending KYC/, /No address on file/, /0%/]],
];

async function open(url: string, path: string, load: () => Promise<{ default: ComponentType }>) {
  const { default: Page } = await load();
  const router = createMemoryRouter([{ path, element: <Page /> }, { path: "*", element: <p>elsewhere</p> }], { initialEntries: [url] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

beforeEach(() => { server.up = false; server.calls = []; });

describe("a failed load", () => {
  it.each(pages)("%s says so, and offers to try again", async (url, path, load, neverSay) => {
    await open(url, path, load);
    expect((await screen.findAllByRole("button", { name: "Try again" })).length).toBeGreaterThan(0);
    expect(document.body.textContent).toMatch(/couldn’t load/);
    for (const words of neverSay) expect(document.body.textContent).not.toMatch(words);
  }, 20_000);

  it("goes away once the server answers", async () => {
    await open("/requests", "/requests", () => import("@/individual/requests/pages/Requests"));
    await screen.findByText("Your requests couldn’t load.");
    server.up = true;
    for (const button of screen.getAllByRole("button", { name: "Try again" })) fireEvent.click(button);
    expect(await screen.findByText("No requests yet")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
  });
});

describe("Home", () => {
  it("asks for the requests and their offers once", async () => {
    server.up = true;
    await open("/dashboard", "/dashboard", () => import("@/individual/dashboard/pages/Dashboard"));
    await waitFor(() => expect(server.calls).toContain("/api/v1/requests"));
    await new Promise((r) => setTimeout(r, 200));
    expect(server.calls.filter((c) => c === "/api/v1/requests")).toHaveLength(1);
    expect(server.calls.filter((c) => c === "/api/v1/finance/snapshot")).toHaveLength(1);
  });
});
