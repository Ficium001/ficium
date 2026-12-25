import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("@/shared/lib/api", () => ({ api }));
vi.mock("@/features/auth/context/AuthContext", () => ({ useAuth: () => ({ user: { email: "priya@example.com" } }) }));
vi.mock("@/shared/ui", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
import YourAlerts from "./YourAlerts";

const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><YourAlerts /></MemoryRouter></QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
beforeEach(() => { api.get.mockReset(); api.patch.mockReset(); });

describe("Your alerts", () => {
  it("switches one off and keeps what the server says", async () => {
    api.get.mockResolvedValue({ data: { new_offer: true, message: true }, error: null });
    api.patch.mockResolvedValue({ data: { new_offer: false, message: true }, error: null });
    await open();
    expect(screen.getByText("The bank's answer").parentElement!.textContent).toContain("Always on");
    expect(screen.queryByText("Your ID check")).toBeNull(); // switched off for everyone in the admin site
    const s = screen.getByRole("switch", { name: "A new offer" });
    await act(async () => { fireEvent.click(s); await new Promise((r) => setTimeout(r, 0)); });
    expect(api.patch).toHaveBeenCalledExactlyOnceWith("/alert-choices", { alert: "new_offer", email: false });
    expect(s.getAttribute("aria-checked")).toBe("false");
  });
  it("stays as it was when it could not be saved, and says so", async () => {
    api.get.mockResolvedValue({ data: { new_offer: true }, error: null });
    api.patch.mockResolvedValue({ data: null, error: { message: "We couldn't reach Ficium.", code: "OFFLINE" } });
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("switch")); await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("couldn't reach");
  });
});
