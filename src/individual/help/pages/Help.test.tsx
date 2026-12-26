import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/shared/lib/api", () => ({ api }));
vi.mock("@/shared/ui", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../../vault/api/vault", () => ({ DOC_TYPE_LABELS: { payslip: "Payslip" } }));
import Help from "./Help";

const DOC = "00000000-0000-4000-8000-0000000000a1";
const request = (over = {}) => ({ id: "h1", ref: "H-00001", kind: "document", status: "needs_you", created_at: "2026-12-26T08:00:00Z", updated_at: "2026-12-26T09:00:00Z",
  document: { id: DOC, doc_type: "payslip", file_name: "october.pdf", doc_date: null, unlocked_until: null },
  messages: [{ from_client: true, body: "I sent October", at: "2026-12-26T08:00:00Z" }, { from_client: false, body: "Which month did the bank ask for?", at: "2026-12-26T09:00:00Z" }], ...over });
let mine: unknown[] = [];
const open = (at = "/help") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[at]}><Help /></MemoryRouter></QueryClientProvider>);
beforeEach(() => {
  mine = [];
  api.get.mockReset().mockImplementation(async (p: string) => ({ data: p === "/help" ? mine : { doc_type: "payslip", file_name: "october.pdf" }, error: null }));
  api.post.mockReset().mockResolvedValue({ data: request(), error: null });
});

describe("Help", () => {
  it("asks about the document that was sent by mistake", async () => {
    open(`/help?document=${DOC}`);
    await screen.findByText("Payslip: october.pdf");
    const send = screen.getByRole("button", { name: "Send to Ficium" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "I sent October, the bank asked for November" } });
    fireEvent.click(send);
    await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith("/help", { kind: "document", text: "I sent October, the bank asked for November", documentId: DOC }));
    await screen.findByRole("button", { name: "Write to us" });
  });
  it("shows the open conversation about that document instead of a second form", async () => {
    mine = [request()];
    open(`/help?document=${DOC}`);
    await screen.findByText("Which month did the bank ask for?");
    expect(screen.queryByRole("button", { name: "Send to Ficium" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Your reply" }), { target: { value: "November" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith("/help/h1/messages", { text: "November" }));
  });
  it("withdraws only when it is said twice, and an answered one takes no reply", async () => {
    mine = [request()];
    const { unmount } = open();
    fireEvent.click(await screen.findByRole("button", { name: "I don't need this any more" }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, withdraw it" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith("/help/h1/withdraw"));
    unmount();
    mine = [request({ status: "answered" })];
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Wrong document sent/ }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
  it("says why it was refused, and keeps what was written", async () => {
    api.post.mockResolvedValue({ data: null, error: { message: "You have 5 requests open with us.", code: "22023" } });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Write to us" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "How long does it take?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to Ficium" }));
    expect((await screen.findByRole("alert")).textContent).toContain("5 requests");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("How long does it take?");
  });
});
