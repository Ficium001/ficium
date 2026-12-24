import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.hoisted(() => vi.fn());
vi.mock("../db.js", () => ({
  getServiceDb: () => ({
    from: () => {
      const q: any = { insert, select: () => q, eq: () => q, then: (ok: any) => Promise.resolve({ count: 0 }).then(ok) };
      return q;
    },
  }),
}));
import { writeBidAcceptedNotification } from "./bid-accepted";

const P = { client_id: "c", request_id: "r", bid_id: "b", institution_name: "MCB", rate: 0.08, rate_type: "fixed", amount_offered: 3e6, term_months: 240 };

describe("the offer accepted alert", () => {
  beforeEach(() => insert.mockReset().mockResolvedValue({ error: null }));
  it.each([
    [3, "240 months. Expect contact within 3 business days."],
    [1, "240 months. Expect contact within 1 business day."],
    [null, "240 months."],
  ])("states only what the bank promised (%s)", async (contact_days, end) => {
    await writeBidAcceptedNotification({ ...P, contact_days });
    expect(insert.mock.calls[0][0].body).toMatch(new RegExp(`${end.replace(/\./g, "\\.")}$`));
  });
});
