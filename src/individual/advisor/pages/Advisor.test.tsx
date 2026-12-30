/** Fixie: each chat on its own, open at its top, and nothing said that it did not work out. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";

type Call = { method: string; path: string; body?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const server = vi.hoisted(() => ({ calls: [] as Call[], answers: {} as Record<string, (c: Call) => unknown> }));
vi.mock("@/shared/lib/apiClient", async (original) => ({
  ...(await original<object>()),
  apiFetch: async (url: string, init: RequestInit = {}) => {
    const call: Call = { method: init.method ?? "GET", path: url.replace("/api/v1", ""), body: init.body && JSON.parse(String(init.body)) };
    server.calls.push(call);
    const answer = server.answers[`${call.method} ${call.path.split("?")[0]}`];
    const got = await answer?.(call);
    return got instanceof Response ? got : Response.json(call.path === "/api/chat" ? got : { ok: true, data: got ?? null });
  },
}));
vi.mock("@/features/auth/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, role: "client", isLoading: false }) }));
vi.mock("../../dashboard/hooks/useDashboard", () => ({ useProfile: () => ({ data: { firstName: "Sam" } }) }));
import Advisor from "./Advisor";

const LOAN = "7b1d9f5e-0000-4000-8000-000000000001";
const SAVINGS = "7b1d9f5e-0000-4000-8000-000000000002";
const wentTo = vi.fn();
Element.prototype.scrollIntoView = function (this: Element) { wentTo(this.textContent); };

function open(url = "/advisor") {
  const router = createMemoryRouter([{ path: "/advisor/:chatId?", element: <Advisor /> }, { path: "*", element: <p>elsewhere</p> }], { initialEntries: ["/dashboard", url] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, client };
}
const talk = () => screen.getByRole("log");
const side = () => screen.getAllByRole("navigation", { name: "History" })[0];
const ask = (question: string) => {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
const sent = (method: string, path: string) => server.calls.filter((c) => c.method === method && c.path === path);
/** An answer that comes when the test says so. */
function held() {
  let give!: (v: unknown) => void;
  const answer = new Promise((r) => { give = r; });
  server.answers["POST /api/chat"] = () => answer;
  return (reply: string) => act(async () => { give({ reply }); });
}

beforeEach(() => {
  localStorage.clear();
  wentTo.mockClear();
  server.calls = [];
  server.answers = {
    "GET /settings": () => ({ "app.fia_free_messages": 3 }),
    "GET /advisor/chats": () => [
      { id: LOAN, title: "How much could I borrow?", last_at: new Date().toISOString() },
      { id: SAVINGS, title: "Where do I start?", last_at: "2026-01-05T08:00:00.123456+00:00" },
    ],
    [`GET /advisor/chats/${LOAN}`]: () => [
      { id: "1", role: "user", content: "How much could I borrow?", created_at: "2026-01-05T08:00:00Z" }, { id: "2", role: "assistant", content: "It depends.", created_at: "2026-01-05T08:00:01Z" },
    ],
    "POST /api/chat": () => ({ reply: "Reply" }),
  };
});

describe("Fixie before it is asked anything", () => {
  it("is a new chat: no figure, no claim of a review, and what it can't see", async () => {
    open();
    expect(await screen.findByText(/Good (morning|afternoon|evening), Sam/)).toBeInTheDocument();
    const shown = screen.getByRole("main").textContent!.replace(/\d+ left this month/, "");
    expect(shown).not.toMatch(/\d|MUR|%/);
    expect(shown).not.toMatch(/looked across|gone over|reviewed your|watching/i);
    expect(shown).toContain("not your bank accounts, cards or insurance");
    await within(side()).findByText("How much could I borrow?");
    expect(server.calls.filter((c) => c.path.startsWith("/advisor")).map((c) => c.path)).toEqual(["/advisor/chats?limit=50"]);
  });

  it("starts one chat when a question is tapped twice", async () => {
    const answer = held();
    open();
    const question = await within(screen.getByRole("main")).findByRole("button", { name: "How much could I borrow?" });
    act(() => { question.click(); question.click(); });
    await answer("Reply");
    await waitFor(() => expect(sent("POST", "/advisor/messages")).toHaveLength(1));
    expect(sent("POST", "/api/chat")).toHaveLength(1);
  });
});

describe("common questions", () => {
  const EARLY = "7b1d9f5e-0000-4000-8000-00000000000f";
  beforeEach(() => {
    server.answers["GET /faqs"] = () => [
      { id: EARLY, topic: "Borrowing", question: "Can I repay a loan early?", answer: "Often yes, but your **contract** decides." },
      { id: LOAN, topic: "Saving", question: "What is a fixed deposit?", answer: "Money left for an agreed time." },
    ];
  });

  it("are the first screen, in place of the questions that ask the chat", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Common questions" })).toBeInTheDocument();
    const main = within(screen.getByRole("main"));
    expect(main.queryByRole("button", { name: "How much could I borrow?" })).toBeNull();
    expect(main.getByText(/not your bank accounts, cards or insurance/)).toBeInTheDocument();
    expect(main.getByRole("textbox")).toBeInTheDocument();
  });

  it("give way to the questions for the chat when they can't be loaded", async () => {
    server.answers["GET /faqs"] = () => { throw new Error("down"); };
    open();
    expect(await within(screen.getByRole("main")).findByRole("button", { name: "How much could I borrow?" })).toBeInTheDocument();
  });

  it("answer at once, ask the AI nothing and use no message up", async () => {
    const { router } = open();
    fireEvent.click(await screen.findByRole("button", { name: "Can I repay a loan early?" }));
    expect(screen.getByText("contract")).toBeInTheDocument();
    expect(screen.getByText("3 left this month")).toBeInTheDocument();
    expect(sent("POST", "/api/chat")).toEqual([]);
    expect(sent("POST", `/faqs/${EARLY}/use`).map((c) => c.body)).toEqual([{ asked: false }]);

    fireEvent.click(screen.getByRole("button", { name: "Ask Fixie about my case" }));
    expect(await screen.findByText("Reply")).toBeInTheDocument();
    expect(sent("POST", "/api/chat")[0].body.messages[0].content).toBe("Can I repay a loan early? What does that mean in my case?");
    expect(sent("POST", `/faqs/${EARLY}/use`).at(-1)?.body).toEqual({ asked: true });
    expect(router.state.location.pathname).toMatch(/^\/advisor\/.+/);
  });

  it("are offered while typing, and what was typed can still be sent", async () => {
    open();
    await screen.findByRole("heading", { name: "Common questions" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Should I repay early" } });
    fireEvent.click(within(screen.getByRole("list", { name: "Ready answers" })).getByRole("button", { name: "Can I repay a loan early?" }));
    expect(screen.getByRole("region", { name: "Can I repay a loan early?" })).toHaveTextContent("your contract decides");
    expect(screen.getByRole("textbox")).toHaveValue("Should I repay early");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Reply")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Can I repay a loan early?" })).toBeNull();
    expect(sent("POST", "/api/chat")[0].body.messages).toEqual([{ role: "user", content: "Should I repay early" }]);
  });

  it("are still there when the month's messages are used, without a way to ask", async () => {
    server.answers["POST /api/chat"] = () => ({ reply: "x" });
    const d = new Date();
    localStorage.setItem(`ficium_ai_msgs_${d.getFullYear()}_${d.getMonth()}`, "3");
    open();
    fireEvent.click(await screen.findByRole("button", { name: "What is a fixed deposit?" }));
    expect(screen.getByText("Money left for an agreed time.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ask Fixie/ })).toBeNull();
  });
});

describe("a chat", () => {
  it("opens at its top; after a question the view goes to that question", async () => {
    open(`/advisor/${LOAN}`);
    expect(await screen.findByText("It depends.")).toBeInTheDocument();
    expect(wentTo).not.toHaveBeenCalled();
    const answer = held();
    ask("And over ten years?");
    expect(await screen.findByText("Fixie is thinking…")).toBeInTheDocument();
    await answer("Less a month.");
    expect(await screen.findByText("Less a month.")).toBeInTheDocument();
    expect(wentTo.mock.calls).toEqual([[expect.stringMatching(/^You: And over ten years\?/)]]);
  });

  it("sends the model this chat only, and saves the answer under its address", async () => {
    const { router } = open();
    ask("How much could I borrow?");
    expect(await screen.findByText("Reply")).toBeInTheDocument();
    const id = router.state.location.pathname.split("/")[2];
    expect(sent("POST", "/api/chat")[0].body).toEqual({ messages: [{ role: "user", content: "How much could I borrow?" }] });
    await waitFor(() => expect(sent("POST", "/advisor/messages")[0]?.body).toEqual({ chatId: id, question: "How much could I borrow?", answer: "Reply", askedAt: expect.any(Number) }));
    await waitFor(() => expect(sent("GET", "/advisor/chats?limit=50")).toHaveLength(2));

    ask("And over ten years?");
    await waitFor(() => expect(sent("POST", "/advisor/messages")[1]?.body).toMatchObject({ chatId: id, question: "And over ten years?" }));
    expect(sent("POST", "/api/chat")[1].body.messages).toEqual([
      { role: "user", content: "How much could I borrow?" }, { role: "assistant", content: "Reply" }, { role: "user", content: "And over ten years?" },
    ]);
    expect(screen.getByText("1 left this month")).toBeInTheDocument();
    await act(() => router.navigate(-1));
    expect(screen.getByText("elsewhere")).toBeInTheDocument(); // not an empty chat on the way back
  });

  it("gets its answer also when another one is on screen by then", async () => {
    const answer = held();
    const { router } = open();
    ask("Help me save");
    await screen.findByText("Fixie is thinking…");
    const asked = router.state.location.pathname;
    fireEvent.click(await within(side()).findByRole("link", { name: "How much could I borrow?" }));
    await screen.findByText("It depends.");
    await answer("Start small.");
    expect(talk()).not.toHaveTextContent("Start small.");
    await act(() => router.navigate(asked));
    expect(talk()).toHaveTextContent("Start small.");
    expect(sent("POST", "/advisor/messages")[0].body.chatId).toBe(asked.split("/")[2]);
  });

  it("says why there is no answer, uses no message up, and asks again without a trace of it", async () => {
    server.answers["POST /api/chat"] = () => Response.json({ ok: false, error: "You've reached today's limit for this feature." }, { status: 429 });
    open();
    ask("Can I afford it?");
    expect(await screen.findByRole("alert")).toHaveTextContent("You've reached today's limit for this feature.");
    expect(screen.getByText("3 left this month")).toBeInTheDocument();
    expect(sent("POST", "/advisor/messages")).toEqual([]);
    server.answers["POST /api/chat"] = () => ({ reply: "Yes." });
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(await screen.findByText("Yes.")).toBeInTheDocument();
    expect(sent("POST", "/api/chat")[1].body).toEqual({ messages: [{ role: "user", content: "Can I afford it?" }] });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is nobody's once they signed out: an answer that comes late is neither shown nor saved", async () => {
    const answer = held();
    const { client } = open();
    ask("Private");
    await screen.findByText("Fixie is thinking…");
    act(() => client.clear()); // what signing out does (AuthContext)
    await answer("Secret");
    expect(sent("POST", "/advisor/messages")).toEqual([]);
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data))).not.toContain("Secret");
  });

  it("that was deleted elsewhere says so", async () => {
    server.answers[`GET /advisor/chats/${SAVINGS}`] = () => Response.json({ ok: false, error: "We couldn't find this chat.", code: "NOT_FOUND" }, { status: 404 });
    open(`/advisor/${SAVINGS}`);
    expect(await screen.findByText(/This chat isn't here any more/)).toBeInTheDocument();
  });
});

describe("the history", () => {
  it("asks before it deletes, says so when it can't, and leaves the chat that was open", async () => {
    server.answers[`DELETE /advisor/chats/${LOAN}`] = () => new Response("", { status: 502 });
    const { router } = open(`/advisor/${LOAN}`);
    await screen.findByText("It depends.");
    fireEvent.click(await within(side()).findByRole("button", { name: "Delete “How much could I borrow?”" }));
    expect(sent("DELETE", `/advisor/chats/${LOAN}`)).toEqual([]);
    fireEvent.click(within(side()).getByRole("button", { name: "Delete" }));
    expect(await within(side()).findByRole("alert")).toHaveTextContent("It couldn’t be deleted. Try again.");
    server.answers[`DELETE /advisor/chats/${LOAN}`] = () => null;
    fireEvent.click(within(side()).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/advisor"));
    expect(within(side()).queryByText("How much could I borrow?")).toBeNull();
    expect(within(side()).getByText("Where do I start?")).toBeInTheDocument();
  });

  it("goes on with older ones from the last one shown", async () => {
    const page = Array.from({ length: 50 }, (_, i) => ({ id: `a${i}`, title: `Chat ${i}`, last_at: `2026-01-05T08:00:00.${100 - i}+00:00` }));
    server.answers["GET /advisor/chats"] = (c) => (c.path.includes("before") ? [{ id: "old", title: "The first one", last_at: "2025-01-05T08:00:00+00:00" }] : page);
    open();
    fireEvent.click(await within(side()).findByRole("button", { name: "Show older" }));
    expect(await within(side()).findByText("The first one")).toBeInTheDocument();
    expect(server.calls.at(-1)?.path).toBe("/advisor/chats?limit=50&before=2026-01-05T08%3A00%3A00.51%2B00%3A00");
    expect(within(side()).queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("on a phone is a panel that going back closes, and that takes no place on the way back", async () => {
    const { router } = open();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByRole("dialog", { name: "History" })).toBeInTheDocument();
    await act(() => router.navigate(-1));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(router.state.location.pathname).toBe("/advisor");

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    fireEvent.click(await within(screen.getByRole("dialog")).findByRole("link", { name: "How much could I borrow?" }));
    expect(await screen.findByText("It depends.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(() => router.navigate(-1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
