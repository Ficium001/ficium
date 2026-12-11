// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../institution-apply.js";

function fakeRes() {
  const r: any = { statusCode: 0, body: undefined, headers: {} as Record<string, string> };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (b: unknown) => { r.body = b; return r; };
  r.setHeader = (k: string, v: string) => { r.headers[k] = v; return r; };
  return r;
}
const call = async (req: Record<string, unknown>) => {
  const res = fakeRes();
  await handler({ method: "POST", headers: {}, body: {}, ...req }, res);
  return res;
};
const fetchMock = vi.fn();

describe("/api/institution-apply forwards to the portal API's public endpoints only", () => {
  beforeEach(() => {
    vi.stubEnv("PORTAL_API_URL", "https://portal.test/");
    fetchMock.mockReset().mockResolvedValue(new globalThis.Response(
      JSON.stringify({ message: "received" }), { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("apply: POSTs the body to /access-requests and passes the answer through", async () => {
    const res = await call({
      url: "/api/institution-apply", body: { institution_name: "Bank" },
      headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1", authorization: "Bearer secret", cookie: "s=1" },
    });
    expect(res.statusCode).toBe(202);
    expect(res.body).toEqual({ message: "received" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://portal.test/access-requests");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ institution_name: "Bank" });
    expect(init.redirect).toBe("error");
    // Only the client IP goes along: never the caller's credentials or cookies.
    expect(init.headers).toEqual({
      "Content-Type": "application/json", Accept: "application/json", "X-Forwarded-For": "203.0.113.7",
    });
  });

  it("verify: goes to /access-requests/verify", async () => {
    await call({ url: "/api/institution-apply/verify?x=1", body: { token: "t" } });
    expect(fetchMock.mock.calls[0]![0]).toBe("https://portal.test/access-requests/verify");
  });

  it("keeps the portal's validation errors (status and detail) for the page to show", async () => {
    fetchMock.mockResolvedValue(new globalThis.Response(
      JSON.stringify({ detail: [{ msg: "Value error, the second administrator must be a different person" }] }),
      { status: 422 }));
    const res = await call({ url: "/api/institution-apply" });
    expect(res.statusCode).toBe(422);
    expect((res.body as any).detail[0].msg).toMatch(/different person/);
  });

  it("only POST for apply and verify", async () => {
    for (const url of ["/api/institution-apply", "/api/institution-apply/verify"]) {
      const res = await call({ method: "GET", url });
      expect(res.statusCode).toBe(405);
      expect(res.headers.Allow).toBe("POST");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("regulators: GET, no body, the portal's cache header passed on", async () => {
    const list = [{ code: "BOM", name: "Bank of Mauritius", country: "MU" }];
    fetchMock.mockResolvedValue(new globalThis.Response(JSON.stringify(list), {
      status: 200, headers: { "Cache-Control": "public, max-age=3600" } }));
    const res = await call({ method: "GET", url: "/api/institution-apply/regulators", headers: { cookie: "s=1" } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(list);
    expect(res.headers["Cache-Control"]).toBe("public, max-age=3600");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://portal.test/access-requests/regulators");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ Accept: "application/json" });
  });

  it("regulators: only GET", async () => {
    const res = await call({ method: "POST", url: "/api/institution-apply/regulators" });
    expect(res.statusCode).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("no other path is reachable, whatever the URL says", async () => {
    for (const url of ["/api/institution-apply/../../internal-admin", "/api/institution-apply/x", "/api/other"]) {
      const res = await call({ url });
      expect(res.statusCode).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("not configured: 503, nothing sent", async () => {
    vi.stubEnv("PORTAL_API_URL", "");
    const res = await call({ url: "/api/institution-apply" });
    expect(res.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a plain-http or credentialed PORTAL_API_URL (Railway private network excepted)", async () => {
    for (const bad of ["http://portal.test", "https://u:p@portal.test"]) {
      vi.stubEnv("PORTAL_API_URL", bad);
      await expect(call({ url: "/api/institution-apply" })).rejects.toThrow(/PORTAL_API_URL/);
    }
    vi.stubEnv("PORTAL_API_URL", "http://ficium-portal-api.railway.internal:8000");
    await call({ url: "/api/institution-apply" });
    expect(fetchMock.mock.calls[0]![0]).toBe("http://ficium-portal-api.railway.internal:8000/access-requests");
  });

  it("portal unreachable: 502 with a generic message, the error stays in the log", async () => {
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:8000"));
    const res = await call({ url: "/api/institution-apply" });
    expect(res.statusCode).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("ECONNREFUSED");
  });

  it("oversized body: 413, nothing sent", async () => {
    const res = await call({ url: "/api/institution-apply", body: { message: "x".repeat(20_000) } });
    expect(res.statusCode).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
