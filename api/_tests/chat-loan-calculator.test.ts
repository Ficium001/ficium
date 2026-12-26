import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));
vi.mock("../_lib/env.js", () => ({ Env: { anthropicApiKey: () => "k", supabaseUrl: () => "", supabaseServiceKey: () => "" } }));
vi.mock("../_lib/auth.js", () => ({ requireUser: async () => ({ id: "u1" }), bearerToken: () => "t", sendAuthError: () => false }));
vi.mock("../_lib/cors.js", () => ({ handleCors: () => false }));
vi.mock("../_lib/api-traffic.js", () => ({ traffic: { fetch: () => fetch } }));
vi.mock("../_lib/ai-quota.js", () => ({ consumeAiQuota: async () => ({ allowed: true }), quotaRefusal: vi.fn() }));
vi.mock("../_lib/appSettings.js", () => ({
  appSettings: async () => ({ "app.fia_enabled": true, "app.fia_max_tokens": 400 }), assistantModel: () => "m",
}));
vi.mock("../_lib/intelligence-service.js", () => ({ IntelligenceService: { getSummary: async () => null } }));
import handler from "../chat.js";
import { runLoanTool } from "../_lib/loan-calculator.js";

const usage = { input_tokens: 10, output_tokens: 5 };
const says = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }], usage });
const asks = (...inputs: object[]) => ({ stop_reason: "tool_use", usage,
  content: [{ type: "text", text: "Let me check." }, ...inputs.map((input, n) => ({ type: "tool_use", id: `t${n}`, name: "loan_calculator", input }))] });
async function ask() {
  const r: any = { code: 0, body: null, status: (c: number) => { r.code = c; return r; }, json: (b: unknown) => { r.body = b; return r; }, setHeader: () => r, end: () => r };
  await handler({ method: "POST", query: {}, body: { messages: [{ role: "user", content: "How much can I borrow?" }] } }, r);
  return r;
}
beforeEach(() => { create.mockReset(); });

describe("Fixie's loan sums", () => {
  it("come from the calculator: the case it once got wrong", async () => {
    const seen: any[] = [];
    create.mockImplementation(async (p: any) => {
      seen.push(structuredClone(p));
      return seen.length === 1
        ? asks({ monthly_payment: 10_000, annual_rate_percent: 30, months: 36 }, { monthly_payment: 20_000, annual_rate_percent: 30, months: 36 })
        : says("About MUR 235,563.");
    });
    const r = await ask();
    expect(seen[0].system).toMatch(/Never work out a loan amount/);
    expect(seen[0].tools.map((t: any) => t.name)).toEqual(["loan_calculator"]);
    const results = seen[1].messages.at(-1).content;
    expect(results.map((x: any) => [x.tool_use_id, JSON.parse(x.content).loan_amount_mur])).toEqual([["t0", 235_563], ["t1", 471_125]]);
    expect(r.body).toEqual({ reply: "About MUR 235,563.", usage: { input_tokens: 20, output_tokens: 10 } });
  });

  it("cannot loop: the last call must answer", async () => {
    create.mockImplementation(async (p: any) => p.tool_choice?.type === "none" ? says("Done.") : asks({ loan_amount: 1, annual_rate_percent: 5, months: 12 }));
    expect((await ask()).body.reply).toBe("Done.");
    expect(create).toHaveBeenCalledTimes(4);
  });

  it("an empty answer is an error, not a blank bubble", async () => {
    create.mockResolvedValue(says(""));
    expect((await ask()).code).toBe(503);
  });
});

describe("the calculator", () => {
  const ok = (i: object) => { const r = runLoanTool(i); expect(r.isError).toBe(false); return JSON.parse(r.text); };
  it("gives payment, total and interest", () => {
    expect(ok({ loan_amount: 500_000, annual_rate_percent: 9, months: 36 }))
      .toMatchObject({ monthly_payment_mur: 15_900, total_repaid_mur: 572_395, total_interest_mur: 72_395 });
  });
  it("handles a zero rate", () => {
    expect(ok({ loan_amount: 12_000, annual_rate_percent: 0, months: 12 })).toMatchObject({ monthly_payment_mur: 1_000, total_interest_mur: 0 });
  });
  it.each([
    [null], [{}], [{ loan_amount: 1000, annual_rate_percent: 0.085, months: 12 }], [{ loan_amount: 1000, annual_rate_percent: 300, months: 12 }],
    [{ loan_amount: 1000, annual_rate_percent: 9, months: 1.5 }], [{ loan_amount: 1000, monthly_payment: 5, annual_rate_percent: 9, months: 12 }],
    [{ annual_rate_percent: 9, months: 12 }], [{ loan_amount: -5, annual_rate_percent: 9, months: 12 }], [{ loan_amount: "1000", annual_rate_percent: 9, months: 12 }],
  ])("refuses %j instead of guessing", (input) => {
    expect(runLoanTool(input).isError).toBe(true);
  });
});
