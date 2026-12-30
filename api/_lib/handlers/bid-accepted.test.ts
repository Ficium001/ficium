import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.hoisted(() => vi.fn());
const home = vi.hoisted(() => vi.fn());
vi.mock("../db.js", () => ({
  getServiceDb: () => ({
    rpc: home,
    from: () => {
      const q: any = { insert, select: () => q, eq: () => q, then: (ok: any) => Promise.resolve({ count: 0 }).then(ok) };
      return q;
    },
  }),
}));
import { writeBidAcceptedNotification } from "./bid-accepted";

const P = { client_id: "c", request_id: "r", bid_id: "b", institution_name: "MCB", rate: 0.08, rate_type: "fixed", amount_offered: 3e6, term_months: 240, answer_due_at: null as string | null };

describe("the offer accepted alert", () => {
  beforeEach(() => {
    insert.mockReset().mockResolvedValue({ error: null });
    home.mockReset().mockResolvedValue({ data: { timezone: "Indian/Mauritius" }, error: null });
  });
  it.each([
    [3, "240 months. Expect contact within 3 business days."],
    [1, "240 months. Expect contact within 1 business day."],
    [null, "240 months."],
  ])("states only what the bank promised (%s)", async (contact_days, end) => {
    await writeBidAcceptedNotification({ ...P, contact_days });
    expect(insert.mock.calls[0][0].body).toMatch(new RegExp(`${end.replace(/\./g, "\\.")}$`));
  });

  it("says the bank is still checking, and by when it answers, in Mauritius time", async () => {
    await writeBidAcceptedNotification({ ...P, contact_days: 3, answer_due_at: "2027-01-11T19:59:59Z" });
    const alert = insert.mock.calls[0][0];
    expect(alert.title).toBe("MCB is checking your file");
    expect(alert.body).toMatch(/It checks your file and answers by Mon,? 11 Jan\.$/);
  });

  it("goes by the clock of the client's country, and is sent even when we can't ask which", async () => {
    const late = { ...P, contact_days: 3, answer_due_at: "2027-01-11T20:30:00Z" };
    await writeBidAcceptedNotification(late);
    home.mockResolvedValue({ data: { timezone: "Africa/Nairobi" }, error: null });
    await writeBidAcceptedNotification(late);
    home.mockResolvedValue({ data: null, error: { message: "down" } });
    await writeBidAcceptedNotification(late);
    expect(insert.mock.calls.map(([a]) => /\d+ Jan/.exec(a.body)![0])).toEqual(["12 Jan", "11 Jan", "11 Jan"]);
  });
});
