import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../db.js", () => ({ getServiceDb: () => ({ rpc }) }));
vi.mock("../api-traffic.js", async (o) => ({ ...(await o<object>()), traffic: { paused: async () => false, record: vi.fn() } }));
import { compose, handle } from "./send-alerts.js";
import { render } from "../mail.js";

const due = { ids: ["n1"], alert: "new_offer", count: 1, to: "priya@example.com", name: "Priya", link: "/requests/r1", product: "personal_loan",
  subject: "You have a new offer", body: "You have a new offer for your {product}. Sign in to see it.", can_switch_off: true };
const answer = () => { const r: any = { code: 0, body: null, status(c: number) { r.code = c; return r; }, json(b: unknown) { r.body = b; return r; } }; return r; };
const sent = vi.fn();

beforeEach(() => {
  process.env.PUBLIC_APP_URL = "https://app-uat.ficium.net"; process.env.RESEND_API_KEY = "test-key";
  rpc.mockReset(); sent.mockReset().mockResolvedValue(new Response("{}", { status: 200 })); vi.stubGlobal("fetch", sent);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { delete process.env.PUBLIC_APP_URL; delete process.env.RESEND_API_KEY; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("alert emails", () => {
  it("says what the admin wrote, about this product, with a link to this environment", () => {
    const m = compose(due, "https://app-uat.ficium.net");
    expect(m.paragraphs).toEqual(["Hello Priya,", "You have a new offer for your personal loan. Sign in to see it."]);
    expect(m.button).toEqual({ label: "See the offer", href: "https://app-uat.ficium.net/requests/r1" });
    expect(m.footer?.href).toBe("https://app-uat.ficium.net/profile/alerts");
  });
  it("puts several offers in one email", () => {
    expect(compose({ ...due, ids: ["a", "b", "c"], count: 3 }, "x")).toMatchObject({ subject: "You have 3 new offers", button: { label: "See the offers" } });
  });
  it("never links outside our app, and has no switch-off link where there is no choice", () => {
    expect(compose({ ...due, link: "//evil.example", can_switch_off: false }, "https://app.ficium.net"))
      .toMatchObject({ button: { href: "https://app.ficium.net/alerts" }, footer: undefined });
  });
  it("escapes names", () => {
    expect(render(compose({ ...due, name: "<img src=x>" }, "https://app.ficium.net")).html).not.toContain("<img");
  });

  it("claims, sends once per email, and reports each one", async () => {
    rpc.mockImplementation(async (fn: string) => ({ data: fn === "claim_alert_emails" ? [due, { ...due, ids: ["n2"], to: "sam@example.com" }] : null, error: null }));
    sent.mockResolvedValueOnce(new Response("{}", { status: 200 })).mockResolvedValueOnce(new Response("no", { status: 500 }));
    const r = answer(); await handle({}, r);
    expect(r).toMatchObject({ code: 200, body: { sent: 1, failed: 1 } });
    expect(rpc).toHaveBeenLastCalledWith("finish_alert_emails", { p_results: [{ ids: ["n1"], ok: true }, { ids: ["n2"], ok: false, error: "HTTP 500" }] });
    const [, first] = sent.mock.calls[0];
    expect(first.headers["Idempotency-Key"]).toBe("alert-n1-1");
    expect(JSON.parse(first.body)).toMatchObject({ from: "Ficium <no-reply@ficium.net>", to: ["priya@example.com"], subject: "You have a new offer" });
  });
  it("sends nothing from a place that does not know its own address", async () => {
    delete process.env.PUBLIC_APP_URL;
    const r = answer(); await handle({}, r);
    expect(r.code).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });
});
