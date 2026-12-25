import { beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock("./apiClient", async (o) => ({ ...(await o<object>()), apiFetch }));
vi.mock("./supabase", () => ({ supabase: { auth: { getSession: vi.fn() } } }));

import { api, sendFile } from "./api";
import { ApiAuthError } from "./apiClient";

const answers = (body: unknown, status = 200) => apiFetch.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("api", () => {
  beforeEach(() => { apiFetch.mockReset(); });

  it("gives the data, and nothing is a valid answer", async () => {
    answers({ ok: true, data: { count: 3 } });
    expect(await api.get("/notifications/unread")).toEqual({ data: { count: 3 }, error: null });
    expect(apiFetch).toHaveBeenCalledWith("/api/v1/notifications/unread", { method: "GET" });
    answers({ ok: true, data: null });
    expect(await api.patch("/profile", { city: "Moka" })).toEqual({ data: null, error: null });
    expect(apiFetch).toHaveBeenLastCalledWith("/api/v1/profile", { method: "PATCH", body: '{"city":"Moka"}' });
  });

  it("never throws, and always has a sentence for the borrower", async () => {
    answers({ ok: false, error: "Check amount: too small", code: "NOT_VALID" }, 422);
    expect((await api.post("/requests", {})).error).toEqual({ message: "Check amount: too small", code: "NOT_VALID" });
    answers("<html>Bad gateway</html>", 502);
    expect((await api.get("/profile")).error).toEqual({ message: "Something went wrong. Please try again.", code: "HTTP_502" });
    answers("<html>a page, not an answer</html>");
    expect((await api.get("/profile")).error).not.toBeNull();
    apiFetch.mockRejectedValue(new ApiAuthError("Your session has ended. Sign in again.", 401, "SESSION_ENDED"));
    expect((await api.get("/profile")).error).toEqual({ message: "Your session has ended. Sign in again.", code: "SESSION_ENDED" });
    apiFetch.mockRejectedValue(new ApiAuthError("Forbidden", 403)); // a firewall's page
    expect((await api.get("/profile")).error).toEqual({ message: "Something went wrong. Please try again.", code: "HTTP_403" });
    apiFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await api.delete("/request-draft")).error).toMatchObject({ code: "OFFLINE" });
  });

  it("sends a file as it is, without the session", async () => {
    const put = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", put);
    const file = new File(["x"], "id.jpg", { type: "image/jpeg" });
    expect(await sendFile("https://storage.example/here?token=t", file)).toBe(true);
    expect(put).toHaveBeenCalledWith("https://storage.example/here?token=t", { method: "PUT", body: file, headers: { "Content-Type": "image/jpeg" } });
    put.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await sendFile("https://storage.example/here", file)).toBe(false);
    vi.unstubAllGlobals();
  });
});
