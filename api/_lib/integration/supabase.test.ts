import { describe, expect, it, vi } from "vitest";
import { appliers } from "./supabase";
import type { Envelope } from "./core";

const env = (type: string): Envelope => ({
  id: "evt_0123456789abcdef", type, version: 1, source: "institution",
  occurred_at: "2026-10-03T09:00:00Z", aggregate_id: "b1", sequence: 1, data: { bid_id: "b1" },
});

describe("bid appliers", () => {
  it.each(["bid.placed", "bid.updated", "bid.withdrawn", "request.declined", "request.window_closed", "market.intelligence", "market.institutions",
    "deal.progress_updated", "deal.documents_updated", "acceptance.answered", "ping"])("%s goes through ONE atomic RPC with the whole envelope and who sent it", async (t) => {
    const rpc = vi.fn(async () => ({ data: "apply", error: null }));
    const out = await appliers({ rpc } as never, "absa")[t](env(t));
    expect(out).toBe("apply");
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("integration_apply", { p_bank: "absa", p_env: env(t), p_refuse: null });
  });

  it("a database error is thrown, so the event is answered 5xx and the sender retries", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: "boom" } }));
    await expect(appliers({ rpc } as never, "shared")["bid.placed"](env("bid.placed"))).rejects.toThrow("apply bid.placed: boom");
  });

  it("pipeline.stage_advanced is deprecated and never handled", () => {
    expect(appliers({ rpc: vi.fn() } as never, "shared")["pipeline.stage_advanced"]).toBeUndefined();
  });
});

describe("chat.message applier (contract 1.9)", () => {
  const chat = (data: Record<string, unknown>): Envelope => ({
    ...env("chat.message"), aggregate_id: "r1",
    data: { message_id: "m1", request_id: "r1", institution_id: "i1", sender_side: "institution",
            sent_at: "2026-10-18T09:00:00Z", ...data },
  });
  const run = async (e: Envelope, result = "apply") => {
    const rpc = vi.fn(async () => ({ data: result, error: null }));
    const out = await appliers({ rpc } as never, "shared")["chat.message"](e);
    return { out, rpc };
  };

  it("a structured message whose body matches the shared renderer is applied", async () => {
    const { rpc } = await run(chat({ template_code: "a.processing_days", params: { days: 5 },
                                     body: "Approval typically takes 5 business days." }));
    expect(rpc).toHaveBeenCalledWith("integration_apply",
      expect.objectContaining({ p_refuse: null }));
  });

  it.each(["your salary must be paid into an account with us", "salary_domiciliation"])(
    "a condition is accepted in words, and as the code banks sent before 1.12 (%s)", async (note) => {
      const { rpc } = await run(chat({ template_code: "a.conditions_note", params: { note: "salary_domiciliation" },
                                       body: `Clarification on conditions: ${note}.` }));
      expect(rpc).toHaveBeenCalledWith("integration_apply", expect.objectContaining({ p_refuse: null }));
    });

  it("a body that differs from its template is refused", async () => {
    const { rpc } = await run(chat({ template_code: "a.processing_days", params: { days: 5 },
                                     body: "Call me at 5 5 5 1 2 3 4" }));
    expect(rpc).toHaveBeenCalledWith("integration_apply",
      expect.objectContaining({ p_refuse: "body does not match its template" }));
  });

  it("a borrower template sent as the bank is refused", async () => {
    const { rpc } = await run(chat({ template_code: "q.fees_breakdown", params: {},
                                     body: "Can you break down the fees on this offer?" }));
    expect(String((rpc.mock.calls[0] as unknown[])[1] && ((rpc.mock.calls[0] as unknown[])[1] as { p_refuse: string }).p_refuse))
      .toMatch(/not available to institution/);
  });

  it("free text goes to the App DB rules; a refused message is acknowledged, not retried", async () => {
    const { out, rpc } = await run(chat({ template_code: null, body: "Hello" }), "refused");
    expect(rpc).toHaveBeenCalledWith("integration_apply", expect.objectContaining({ p_refuse: null }));
    expect(out).toBe("apply");
  });
});
