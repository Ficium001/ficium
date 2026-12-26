/**
 * @module shared/lib/apiClient
 * @description
 *   The single entry point for calling our serverless API routes.
 *   Attaches the caller's access token as a Bearer header
 *   so the server-side auth gate (api/_lib/auth.ts → requireUser) can
 *   verify identity. One place to change auth transport for every call.
 *
 *   Screens use shared/lib/api, which gives data or a sentence for the borrower.
 *   Call apiFetch directly only for an answer that isn't in that shape (a stream, say):
 *     const res = await apiFetch("/api/market", { method: "POST", body });
 *
 *   On 401/403 it surfaces a typed ApiAuthError so callers can react
 *   (e.g. prompt re-login) instead of silently failing.
 *
 * @owner Ficium Engineering
 */

import { supabase } from "./supabase";
import { apiUrl } from "@/shared/platform/endpoints";

export class ApiAuthError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = "UNAUTHORIZED") {
    super(message);
    this.name = "ApiAuthError";
    this.status = status;
    this.code = code;
  }
}

/**
 * A connection that is up but carries nothing would keep a screen loading for minutes.
 * Writes get longer: a phone may be sending photos, and the server itself may take 30 seconds (server/index.ts).
 */
const READ_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 90_000;

/** Current access token, or null if signed out. */
async function accessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/**
 * fetch() wrapper that injects the Authorization header. Header casing and
 * existing options are preserved; callers can still pass method/body/etc.
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (!headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }

  const reading = (init.method ?? "GET") === "GET";
  const signal = init.signal ?? AbortSignal.timeout(reading ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
  const res = await fetch(apiUrl(input), { ...init, headers, signal });

  if (res.status === 401 || res.status === 403) {
    let code = "UNAUTHORIZED";
    let message = res.status === 403 ? "Forbidden" : "Not authenticated";
    try {
      const body = await res.clone().json();
      code = body?.code ?? code;
      message = body?.error ?? body?.message ?? message;
    } catch { /* non-JSON error body */ }
    throw new ApiAuthError(message, res.status, code);
  }

  return res;
}

