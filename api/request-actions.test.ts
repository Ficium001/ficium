/** Tracker and relist run on the borrower side's own data: no direct link to the portal. */
import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.fn();
vi.mock("./_lib/auth.js", () => ({
  requireUser: vi.fn(async () => ({ id: "client-1" })),
  sendAuthError: vi.fn(() => false),
}));
vi.mock("./_lib/db.js", () => ({ getServiceDb: () => ({ rpc }) }));
import handler from "./request-actions";

function res() {
  const r: any = { statusCode: 0, body: null };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (b: unknown) => { r.body = b; return r; };
  r.setHeader = () => r;
  return r;
}

const fetchSpy = vi.spyOn(globalThis, "fetch");
beforeEach(() => { rpc.mockReset(); fetchSpy.mockReset(); });

describe("tracker", () => {
  it("reads the deal's progress from the borrower side's own copy, never the portal", async () => {
    rpc.mockResolvedValue({ data: { pipeline_id: "p1", status: "active", stages: [] }, error: null });
    const r = res();
    await handler({ method: "GET", query: { action: "tracker", requestId: "req-1" }, headers: {} }, r);
    expect(r.statusCode).toBe(200);
    expect(rpc).toHaveBeenCalledWith("integration_deal_progress_for", { p_client_id: "client-1", p_request_id: "req-1" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is 'pending' until the bank's first progress event arrives", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const r = res();
    await handler({ method: "GET", query: { action: "tracker", requestId: "req-1" }, headers: {} }, r);
    expect(r.body.data).toMatchObject({ status: "pending", stages: [] });
  });
});

describe("relist", () => {
  it("relists on the borrower's own side, never calling the portal", async () => {
    rpc.mockResolvedValue({ data: { request_id: "req-1", status: "open" }, error: null });
    const r = res();
    await handler({ method: "POST", query: {}, body: { action: "relist", requestId: "req-1" }, headers: {} }, r);
    expect(r.statusCode).toBe(200);
    expect(rpc).toHaveBeenCalledWith("relist_request", { p_client_id: "client-1", p_request_id: "req-1" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([["RELIST_NOT_FOUND", 404], ["RELIST_NOT_ALLOWED", 409], ["RELIST_ALREADY_DONE", 409], ["RELIST_JOINT_NOT_SUPPORTED", 409]])("maps %s", async (code, status) => {
    rpc.mockResolvedValue({ data: null, error: { message: code } });
    const r = res();
    await handler({ method: "POST", query: {}, body: { action: "relist", requestId: "req-1" }, headers: {} }, r);
    expect(r.statusCode).toBe(status);
  });

  it("tells a client who is no longer verified what to do", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Verify your identity before you post a request.", hint: "kyc_required" } });
    const r = res();
    await handler({ method: "POST", query: {}, body: { action: "relist", requestId: "req-1" }, headers: {} }, r);
    expect(r.statusCode).toBe(403);
    expect(JSON.stringify(r.body)).toContain("Verify your identity");
  });
});

describe("chat-send", () => {
  const post = async (body: Record<string, unknown>, rpcResult: unknown = { data: { id: "m1" }, error: null }) => {
    rpc.mockResolvedValue(rpcResult);
    const r = res();
    await handler({ method: "POST", query: {}, body: { action: "chat-send", ...body }, headers: {} }, r);
    return r;
  };
  const ids = { requestId: "00000000-0000-4000-8000-000000000001", institutionId: "00000000-0000-4000-8000-000000000060" };

  it("renders a structured message on the server with the contract, never trusting a client body", async () => {
    const r = await post({ ...ids, templateCode: "q.fees_breakdown", body: "anything the browser says" });
    expect(r.statusCode).toBe(200);
    expect(rpc).toHaveBeenCalledWith("integration_send_borrower_message", expect.objectContaining({
      p_client_id: "client-1", p_template_code: "q.fees_breakdown",
      p_body: "Can you break down the fees on this offer?" }));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a bank's template from a borrower", async () => {
    expect((await post({ ...ids, templateCode: "a.rate_final" })).statusCode).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says when the bank can no longer answer", async () => {
    const r = await post({ ...ids, templateCode: "q.insurance" }, { data: null, error: { message: "CHAT_NO_OFFER" } });
    expect(r.statusCode).toBe(409);
    expect(JSON.stringify(r.body)).toContain("offer has ended");
  });

  it("maps the database rules (closed thread, free text too early) to 409", async () => {
    const r = await post({ ...ids, body: "hello" }, { data: null, error: { message: "This conversation is closed" } });
    expect(r.statusCode).toBe(409);
  });
});

describe("chat-threads", () => {
  const get = async (data: unknown, query: Record<string, string> = { requestId: "req-1" }) => {
    rpc.mockResolvedValue({ data, error: null });
    const r = res();
    await handler({ method: "GET", query: { action: "chat-threads", ...query }, headers: {} }, r);
    return r;
  };

  it("returns the caller's conversations and only the questions that fit the product", async () => {
    const threads = [{ institution_id: "i1", name: "Harbour Bank", state: "open" }];
    const r = await get({ product_type: "savings_plan", identity_shared: false, threads });
    expect(rpc).toHaveBeenCalledWith("integration_chat_threads_for", { p_client_id: "client-1", p_request_id: "req-1" });
    expect(r.body.data.threads).toEqual(threads);
    const codes = r.body.data.questions.map((q: { code: string }) => q.code);
    expect(codes).toContain("q.docs_required");
    expect(codes).not.toContain("q.insurance");
    expect((await get({ product_type: "mortgage", threads })).body.data.questions).toHaveLength(8);
  });

  it("is 404 for someone else's request, 400 without one", async () => {
    expect((await get(null)).statusCode).toBe(404);
    expect((await get(null, {})).statusCode).toBe(400);
  });
});

describe("portfolio", () => {
  it("comes from this side's own deal progress, never the portal", async () => {
    rpc.mockResolvedValue({ data: [{ id: "p1" }], error: null });
    const r = res();
    await handler({ method: "GET", query: { action: "portfolio" }, headers: {} }, r);
    expect(r.statusCode).toBe(200);
    expect(r.body.data).toEqual({ facilities: [{ id: "p1" }] });
    expect(rpc).toHaveBeenCalledWith("integration_portfolio_for", { p_client_id: "client-1" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
