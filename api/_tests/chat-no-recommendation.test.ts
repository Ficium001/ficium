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

const res = () => { const r: any = { status: () => r, json: () => r, setHeader: () => r, end: () => r }; return r; };

describe("Fixie never picks an offer for the client", () => {
  beforeEach(() => { create.mockReset().mockResolvedValue({ content: [{ type: "text", text: "ok" }], usage: {} }); });

  it("sends the rule with every coach message", async () => {
    await handler({ method: "POST", query: {}, body: { messages: [{ role: "user", content: "Which offer should I take?" }] } }, res());
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0].system).toMatch(/Never recommend an offer or a bank/);
  });
});
