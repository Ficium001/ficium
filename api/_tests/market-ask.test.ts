import { beforeEach, describe, expect, it, vi } from "vitest";

const ai = vi.hoisted(() => ({ asked: [] as any[], pieces: ["Rates ", "held."], fail: null as Error | null, abort: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class {
  messages = { stream: (request: unknown) => {
    ai.asked.push(request);
    return {
      aborted: false, abort: ai.abort,
      async *[Symbol.asyncIterator]() {
        if (ai.fail) throw ai.fail;
        for (const text of ai.pieces) yield { type: "content_block_delta", delta: { type: "text_delta", text } };
      },
    };
  } };
} }));
vi.mock("../_lib/env.js", () => ({ Env: { anthropicApiKey: () => "k" } }));
vi.mock("../_lib/auth.js", () => ({ requireUser: async () => ({ id: "u1" }), sendAuthError: () => false }));
vi.mock("../_lib/cors.js", () => ({ handleCors: () => false }));
vi.mock("../_lib/ai-quota.js", () => ({ consumeAiQuota: async () => ({ allowed: true }), quotaRefusal: vi.fn() }));
vi.mock("../_lib/appSettings.js", () => ({ setting: async () => 15 }));
import handler, { askInput } from "../market.js";

async function ask(action: string, body: unknown) {
  const sent: string[] = [], on: Record<string, () => void> = {};
  const res: any = { status: (s: number) => { res.code = s; return res; }, json: (b: unknown) => { res.body = b; }, setHeader: () => res,
    write: (s: string) => sent.push(s), end: () => {}, on: (event: string, f: () => void) => { on[event] = f; } };
  await handler({ method: "POST", query: { action }, body }, res);
  return { sent: sent.join(""), on, res };
}

beforeEach(() => { ai.asked = []; ai.fail = null; ai.abort.mockReset(); });

describe("the market AI", () => {
  it("answers from the figures on the page, and is told never to say what to do", async () => {
    const { sent } = await ask("ask", { question: "Is now a good time to borrow?", snapshot: { "Repo Rate": "4.50%" }, history: [] });
    expect(sent).toContain('{"text":"Rates "}');
    expect(ai.asked[0].system).toMatch(/Never recommend a bank, a product or a time to act/);
    expect(ai.asked[0].messages.at(-1).content).toContain("- Repo Rate: 4.50%");
  });

  it("cuts what it is sent to size, whatever arrives", async () => {
    const huge = "x".repeat(100_000);
    const input = askInput({
      question: huge, history: Array(50).fill({ role: "system", content: huge }),
      snapshot: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`${i}${huge}`, huge])),
    })!;
    expect(input.question).toHaveLength(500);
    expect(input.figures.length).toBeLessThan(2_500);
    expect(input.history).toHaveLength(6);
    expect(input.history.every((m) => m.role === "user" && m.content.length === 2_000)).toBe(true);
    expect(askInput({ question: "  " })).toBeNull();
    expect(askInput(null)).toBeNull();
    await ask("summary", { repoRate: huge, usdChange: huge });
    expect(ai.asked[0].messages[0].content.length).toBeLessThan(600);
  });

  it("stops the model when the app has gone", async () => {
    const { on } = await ask("ask", { question: "What is the repo rate?" });
    on.close();
    expect(ai.abort).toHaveBeenCalled();
  });

  it("keeps the provider's error to itself", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ai.fail = new Error("model: claude-x not_found_error req_123");
    const { sent } = await ask("ask", { question: "Hello?" });
    expect(sent).toContain("AI is unavailable just now.");
    expect(sent).not.toContain("req_123");
  });
});
