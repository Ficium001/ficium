import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ getChatOverview: vi.fn(), getMessages: vi.fn(), sendMessage: vi.fn(), markThreadRead: vi.fn() }));
vi.mock("../api/chat", () => api);
import ChatPanel from "./ChatPanel";

const thread = (o: object) => ({ institution_id: "a", name: "Harbour Bank", anonymous: false, rate: 0.05, knows_client: false, knows: [],
  state: "open", closed_reason: null, unread: 0, ...o });
const QUESTIONS = [{ code: "q.insurance", label: "Is insurance required?" }, { code: "q.docs_required", label: "What documents will you need?" }];
const said = (sender_type: string, body: string, template_code: string | null = null) =>
  ({ id: body, sender_type, body, template_code, created_at: new Date().toISOString() });

function show(threads: object[], messages: Record<string, object[]> = {}, at = "/requests/r1?tab=chat") {
  api.getChatOverview.mockResolvedValue({ identity_shared: false, threads, questions: QUESTIONS });
  api.getMessages.mockImplementation((_r: string, bank: string) => Promise.resolve(messages[bank] ?? []));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}><ChatPanel requestId="r1" /></MemoryRouter>
    </QueryClientProvider>);
}
const provider = (name: string) => screen.findByRole("heading", { name });
const question = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.markThreadRead.mockResolvedValue(undefined);
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("which conversation", () => {
  const two = [thread({}), thread({ institution_id: "b", name: "Reef Bank", unread: 2 })];

  it("opens the provider an alert points at", async () => {
    show(two, {}, "/requests/r1?tab=chat&bank=a");
    expect(await provider("Harbour Bank")).toBeTruthy();
  });

  it("otherwise opens the one with something new, and stays there once it is read", async () => {
    show(two);
    expect(await provider("Reef Bank")).toBeTruthy();
    await waitFor(() => expect(api.markThreadRead).toHaveBeenCalledWith("r1", "b"));
    expect(screen.getByRole("heading", { name: "Reef Bank" })).toBeTruthy();
  });

  it("tells providers that hide their name apart by their rate", async () => {
    const hidden = { name: "Anonymous institution", anonymous: true };
    show([thread({ ...hidden, rate: 0.045 }), thread({ ...hidden, institution_id: "b", rate: 0.0525 })]);
    expect(await provider("Anonymous institution, 4.50%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Anonymous institution, 5.25%" }));
    expect(await provider("Anonymous institution, 5.25%")).toBeTruthy();
  });

  it("explains an empty tab", async () => {
    show([]);
    expect(await screen.findByText(/When a provider makes you an offer/)).toBeTruthy();
  });
});

describe("before accepting an offer", () => {
  it("shows my question at once and does not let me ask it twice", async () => {
    show([thread({})]);
    await provider("Harbour Bank");
    api.sendMessage.mockResolvedValue(said("client", "Is insurance required for this facility?", "q.insurance"));
    fireEvent.click(question(/Is insurance required/));
    expect(await screen.findByText("Is insurance required for this facility?")).toBeTruthy();
    expect(api.sendMessage).toHaveBeenCalledExactlyOnceWith("r1", "a", { templateCode: "q.insurance" });
    expect(question(/Is insurance required/).disabled).toBe(true);
    expect(question(/What documents/).disabled).toBe(false);
    expect(screen.getByText(/alert in the app when Harbour Bank answers/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("lets me ask again after an answer", async () => {
    show([thread({})], { a: [said("client", "Is insurance required for this facility?", "q.insurance"), said("institution", "Insurance is required for this facility.")] });
    await screen.findByText("Insurance is required for this facility.");
    expect(question(/Is insurance required/).disabled).toBe(false);
  });

  it.each([
    [{ knows: ["full_name", "phone", "email", "address", "date_of_birth", "document_number"] }, "Harbour Bank can see your name, phone, email, address, date of birth and ID number."],
    [{ knows: ["full_name", "phone"] }, "Harbour Bank can see your name and phone, not your email, address, date of birth or ID number."],
    [{ knows: ["full_name"], anonymous: true, name: "Anonymous institution" }, "This provider can see your name, not your phone, email, address, date of birth or ID number. You see its name once you accept its offer."],
    [{}, "Harbour Bank doesn't know who you are."],
    [{ anonymous: true, name: "Anonymous institution" }, "You see this provider's name, and it sees yours, once you accept its offer."],
  ])("says truthfully who knows whom", async (o, text) => {
    show([thread(o)]);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it("says why a message was not sent", async () => {
    show([thread({})]);
    await provider("Harbour Bank");
    api.sendMessage.mockRejectedValue(new Error("This offer has ended, so the provider can no longer answer here"));
    fireEvent.click(question(/Is insurance required/));
    expect((await screen.findByRole("alert")).textContent).toContain("This offer has ended");
  });
});

describe("after accepting an offer", () => {
  const won = thread({ state: "won", knows_client: true });
  const lost = thread({ institution_id: "b", name: "Reef Bank", state: "closed", closed_reason: "other_accepted", unread: 1 });

  it("opens free text with the chosen provider, and keeps the others readable", async () => {
    show([won, lost], { b: [said("institution", "The offered rate is final.")] });
    await provider("Harbour Bank");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  When can I sign?  " } });
    api.sendMessage.mockResolvedValue(said("client", "When can I sign?"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("When can I sign?")).toBeTruthy();
    expect(api.sendMessage).toHaveBeenCalledWith("r1", "a", { body: "When can I sign?" });
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Show 1 closed" }));
    fireEvent.click(screen.getByRole("button", { name: /Reef Bank/ }));
    expect(await screen.findByText("The offered rate is final.")).toBeTruthy();
    expect(screen.getByText("Closed because you accepted another offer.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps what I typed when it could not be sent", async () => {
    show([won]);
    await provider("Harbour Bank");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Hello" } });
    api.sendMessage.mockRejectedValue(new Error("Something went wrong. Try again."));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Hello");
  });
});

describe("reading", () => {
  it("shows an answer within seconds, and marks it read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      show([thread({})]);
      await provider("Harbour Bank");
      api.getMessages.mockResolvedValue([said("institution", "The offered rate is final.")]);
      api.getChatOverview.mockResolvedValue({ identity_shared: false, threads: [thread({ unread: 1 })], questions: QUESTIONS });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await screen.findByText("The offered rate is final.")).toBeTruthy();
      await waitFor(() => expect(api.markThreadRead).toHaveBeenCalledWith("r1", "a"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not mark messages read while the app is in the background", async () => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    show([thread({ unread: 1 })]);
    await provider("Harbour Bank");
    expect(api.markThreadRead).not.toHaveBeenCalled();
  });

  it("an ended offer says so and takes no questions", async () => {
    show([thread({ state: "closed", closed_reason: "offer_ended" })], { a: [said("institution", "Insurance is required for this facility.")] });
    expect(await screen.findByText("Closed because this offer has ended.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Is insurance/ })).toBeNull();
  });
});
