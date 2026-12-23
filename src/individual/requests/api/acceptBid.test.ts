import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

const bidAccepted = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/lib/supabase", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } },
  getCachedUser: vi.fn(),
}));
vi.mock("../../../shared/lib/audit", () => ({ audit: { bidAccepted } }));
vi.mock("@/shared/platform", () => ({ apiUrl: (p: string) => p, confirmSensitiveAction: async () => true }));

import { acceptBid } from "./requests";

const answer = (body: BodyInit, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
const REVEAL = {
  institution_id: "i", institution_name: "MCB", legal_name: "MCB Ltd", contact_person: "A. Person",
  contact_email: "a@bank.example", contact_phone: null, logo_url: null,
};

describe("acceptBid", () => {
  beforeEach(() => bidAccepted.mockReset());
  afterEach(() => vi.unstubAllGlobals());

  it("returns the bank's details from the server's { ok, data } answer", async () => {
    answer(JSON.stringify({ ok: true, data: REVEAL }));
    await expect(acceptBid("b1", "r1")).resolves.toEqual({ ok: true, reveal: REVEAL });
    expect(bidAccepted).toHaveBeenCalledWith("b1", "r1");
  });

  it.each(["<html>", "{}", JSON.stringify({ ok: true, data: {} })])(
    "still reports an acceptance when the details can't be read: %s", async (body) => {
      answer(body);
      await expect(acceptBid("b1", "r1")).resolves.toEqual({ ok: true, reveal: null });
      expect(bidAccepted).toHaveBeenCalledOnce();
    });

  it("reports a refusal as a failure and records no acceptance", async () => {
    answer(JSON.stringify({ ok: false, error: "Request already accepted" }), 409);
    await expect(acceptBid("b1", "r1")).resolves.toEqual({ ok: false, error: "Request already accepted" });
    expect(bidAccepted).not.toHaveBeenCalled();
  });
});
