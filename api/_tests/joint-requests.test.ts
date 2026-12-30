/** Joint invitations, with the app's own calls answered by the real server code. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const REQUEST = "7b1d9f5e-0000-4000-8000-000000000001";
const state = vi.hoisted(() => ({
  me: "client-1", sentToday: 0, mailOk: true, tables: {} as Record<string, unknown>,
  rpc: vi.fn(), sendMail: vi.fn(),
}));
vi.mock("../_lib/auth.js", () => ({ requireUser: async () => ({ id: state.me }), sendAuthError: () => false }));
vi.mock("../_lib/appSettings.js", () => ({ setting: async () => 7 }));
vi.mock("../_lib/mail.js", () => ({ sendMail: state.sendMail }));
vi.mock("../_lib/db.js", () => ({
  getServiceDb: () => ({
    rpc: state.rpc,
    from: (table: string) => {
      const answer = async () => ({ data: state.tables[table] ?? null, error: null, count: state.sentToday });
      const query: Record<string, unknown> = { single: answer, maybeSingle: answer, then: (ok: (v: unknown) => unknown) => answer().then(ok) };
      for (const step of ["select", "eq", "gte", "or", "neq", "order", "limit", "in"]) query[step] = () => query;
      return query;
    },
  }),
}));
// The app's request goes straight to the server's handler.
vi.mock("@/shared/lib/apiClient", async (original) => {
  const { default: handler } = await import("../request-actions.js");
  return {
    ...(await original<object>()),
    apiFetch: async (path: string, init: { method?: string; body?: string } = {}) => {
      const url = new URL(path, "https://app.ficium.net");
      let status = 0, body: unknown;
      const res = { status: (s: number) => { status = s; return res; }, json: (b: unknown) => { body = b; return res; }, setHeader: () => res };
      await handler({ method: init.method ?? "GET", query: Object.fromEntries(url.searchParams), body: init.body ? JSON.parse(init.body) : {}, headers: {} }, res);
      return new Response(JSON.stringify(body), { status });
    },
  };
});

// Browser code, which this project's type-check doesn't cover: the name in a variable keeps it out.
const app = "@/individual/couple/api/couple";
const { createInvitation, getCouple, getJointState, goAheadAlone, leaveJointRequest, previewInvitation, respondToInvitation } = await import(app);

const invite = (email = " Partner@Example.mu ") => createInvitation({ requestId: REQUEST, invitedEmail: email });

beforeEach(() => {
  Object.assign(state, { me: "client-1", sentToday: 0, tables: {
    requests: { id: REQUEST, client_id: "client-1", product_type: "mortgage", amount: 5_000_000, status: "open" },
    clients: { full_name: "Asha Test" },
  } });
  state.rpc.mockReset().mockResolvedValue({ data: "inv-1", error: null });
  state.sendMail.mockReset().mockResolvedValue({ ok: true });
});

describe("inviting a co-applicant", () => {
  it("reaches the server, and the email goes to the partner", async () => {
    expect(await invite()).toEqual({ ok: true, data: { invitationId: "inv-1" } });
    expect(state.rpc).toHaveBeenCalledWith("create_request_invitation", expect.objectContaining({
      p_request_id: REQUEST, p_inviter_client_id: "client-1", p_invited_email: "partner@example.mu" }));
    expect(state.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: "partner@example.mu" }));
  });

  it("says so when the email didn't go out", async () => {
    state.sendMail.mockResolvedValue({ ok: false, error: "HTTP 500" });
    expect(await invite()).toEqual({ ok: false, error: expect.stringMatching(/didn't go out/) });
  });

  it("refuses something that isn't an address, and a request that isn't theirs", async () => {
    expect(await invite("not an address")).toEqual({ ok: false, error: "Enter a valid email address for your partner." });
    state.me = "someone-else";
    expect(await invite()).toEqual({ ok: false, error: "We couldn't find this request." });
    expect(state.sendMail).not.toHaveBeenCalled();
  });

  it("stops one client from having us send emails all day", async () => {
    state.sentToday = 10;
    expect(await invite()).toEqual({ ok: false, error: expect.stringMatching(/tomorrow/) });
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe("answering an invitation", () => {
  it.each([["accept", "accept_request_invitation"], ["decline", "decline_request_invitation"]] as const)("%s reaches the server", async (answer, fn) => {
    expect(await respondToInvitation("token", answer)).toMatchObject({ ok: true });
    expect(state.rpc).toHaveBeenCalledWith(fn, expect.anything());
  });

  it("accepting carries what was agreed to", async () => {
    await respondToInvitation("token", "accept");
    expect(state.rpc).toHaveBeenCalledWith("accept_request_invitation", expect.objectContaining({ p_client_id: "client-1", p_terms: "joint-1" }));
  });

  it("gives a sentence, never the database's own words", async () => {
    state.rpc.mockResolvedValue({ data: null, error: { message: "kyc_required" } });
    expect(await respondToInvitation("token", "accept")).toEqual({ ok: false, error: "Verify your identity first, then accept the invitation." });
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.rpc.mockResolvedValue({ data: null, error: { message: 'relation "secret_table" does not exist' } });
    expect(await respondToInvitation("token", "accept")).toEqual({ ok: false, error: "Something went wrong. Please try again." });
  });
});

it("shows an invitation, and the couple", async () => {
  expect(await previewInvitation("nope")).toEqual({ ok: false, error: "We couldn't find this invitation." });
  state.tables.request_invitation = { request_id: REQUEST, status: "pending", expires_at: "x", proposed_role: "co_applicant", inviter_client_id: "client-1" };
  expect(await previewInvitation("token")).toMatchObject({ ok: true, data: { inviterFirstName: "Asha" } });
  state.tables = {};
  expect(await getCouple()).toEqual({ couple: null, pendingInvitationsSent: [], pendingInvitationsReceived: [] });
});

describe("a request that waits", () => {
  it("says who it waits for, to the one who asked only", async () => {
    state.tables.request_invitation = [{ invited_email: "partner@example.mu", status: "pending", expires_at: "2027-01-10T00:00:00Z" }];
    state.tables.request_participant = [{ role: "co_applicant", clients: { full_name: "Dev Test" } }];
    expect(await getJointState(REQUEST)).toEqual({
      invitation: { email: "partner@example.mu", status: "pending", expiresAt: "2027-01-10T00:00:00Z" }, people: [{ role: "co_applicant", name: "Dev Test" }] });
    state.me = "someone-else";
    await expect(getJointState(REQUEST)).rejects.toThrow(/couldn't find this request/);
  });

  it("goes ahead alone, and a partner leaves, each as themselves", async () => {
    expect(await goAheadAlone(REQUEST)).toMatchObject({ ok: true });
    expect(state.rpc).toHaveBeenCalledWith("go_ahead_alone", { p_request_id: REQUEST, p_client_id: "client-1" });
    expect(await leaveJointRequest(REQUEST)).toMatchObject({ ok: true });
    expect(state.rpc).toHaveBeenCalledWith("leave_joint_request", { p_request_id: REQUEST, p_client_id: "client-1" });
    state.rpc.mockResolvedValue({ data: null, error: { message: "offer_accepted" } });
    expect(await leaveJointRequest(REQUEST)).toEqual({ ok: false, error: expect.stringMatching(/Tell the bank/) });
  });
});
