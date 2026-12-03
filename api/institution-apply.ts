import { Env } from "./_lib/env.js";
import { Response } from "./_lib/response.js";

export const config = { runtime: "nodejs" };

/**
 * Institution applications: a same-origin pass-through to the institution portal API.
 *
 *   POST /api/institution-apply         -> {PORTAL_API_URL}/access-requests
 *   POST /api/institution-apply/verify  -> {PORTAL_API_URL}/access-requests/verify
 *
 * Why here: the site is served by a static Cloudflare Worker, and only /api/* reaches code
 * (through the Tunnel to this API). The old Vercel rewrite of /institution-apply does not exist
 * there, so the form got a 405. Keeping it same-origin means the portal API needs no CORS
 * exception and the page's CSP stays connect-src 'self'.
 *
 * What it is NOT: no credentials are added (both endpoints are public), nothing is stored, and
 * only these two fixed paths are reachable: the path never comes from the request. The portal
 * API validates the body and applies its own rate limit; the client's IP goes along in
 * X-Forwarded-For.
 */
const TARGETS: Readonly<Record<string, string>> = {
  "/api/institution-apply": "/access-requests",
  "/api/institution-apply/verify": "/access-requests/verify",
};
const MAX_BODY_BYTES = 16 * 1024; // an application is a few hundred bytes
const TIMEOUT_MS = 15_000;

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);

  const path = new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, "");
  const target = TARGETS[path];
  if (!target) return Response.error(res, "Not found", 404, "NOT_FOUND");

  const base = Env.portalApiUrl();
  if (!base) return Response.error(res, "Applications are unavailable right now", 503, "NOT_CONFIGURED");

  const body = JSON.stringify(req.body ?? {});
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) return Response.error(res, "Payload too large", 413);

  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  const xff = req.headers?.["x-forwarded-for"];
  if (typeof xff === "string" && xff) headers["X-Forwarded-For"] = xff.split(",")[0]!.trim();

  let upstream: globalThis.Response;
  try {
    upstream = await fetch(`${base}${target}`, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(JSON.stringify({
      level: "error", msg: "institution_apply_upstream", target,
      error: err instanceof Error ? err.name : String(err),
    }));
    return Response.error(res, "Could not reach Ficium. Try again shortly.", 502, "UPSTREAM");
  }

  // Pass the portal's answer through unchanged: the page reads its `detail` messages.
  const data = await upstream.json().catch(() => ({}));
  res.status(upstream.status).json(data);
}
