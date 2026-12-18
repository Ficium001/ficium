import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const loadDraft = vi.hoisted(() => vi.fn());
vi.mock("../api/draft", () => ({ loadDraft }));
import { DraftBanner } from "./DraftBanner";

const wrap = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><DraftBanner /></MemoryRouter>
  </QueryClientProvider>);

describe("DraftBanner", () => {
  it("links straight back into a saved application", async () => {
    loadDraft.mockResolvedValue({ draft: { summary: "Vehicle Loan, MUR 500,000" }, updatedAt: new Date().toISOString() });
    wrap();
    const link = await screen.findByRole("link", { name: /Unfinished application/ });
    expect(link.getAttribute("href")).toBe("/requests/new?resume=1");
    expect(link.textContent).toContain("Vehicle Loan, MUR 500,000");
  });
  it("shows nothing without a draft", async () => {
    loadDraft.mockResolvedValue(null);
    const { container } = wrap();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
  });
});
