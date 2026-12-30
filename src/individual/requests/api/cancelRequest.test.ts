import { vi, describe, it, expect, beforeEach } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/api", () => ({ api: { post } }));

import { cancelRequest } from "./requests";

describe("cancelRequest", () => {
  beforeEach(() => post.mockReset());

  it("asks our server, naming only the request", async () => {
    post.mockResolvedValue({ data: { ok: true }, error: null });
    await expect(cancelRequest("r1")).resolves.toEqual({ ok: true });
    expect(post).toHaveBeenCalledWith("/requests/r1/cancel");
  });

  it("explains a request that is no longer open", async () => {
    post.mockResolvedValue({ data: { ok: false, error: "request_not_open", status: "accepted" }, error: null });
    const res = await cancelRequest("r1");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/no longer open/);
  });

  it("says to try again when the server can't be reached", async () => {
    post.mockResolvedValue({ data: null, error: { message: "Something went wrong.", code: "DATABASE" } });
    const res = await cancelRequest("r1");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/try again/);
  });

  it("falls back to a generic message for an unknown code", async () => {
    post.mockResolvedValue({ data: { ok: false, error: "something_new" }, error: null });
    const res = await cancelRequest("r1");
    if (!res.ok) expect(res.error).toMatch(/Try again/);
  });
});
