/**
 * Our API, /api/v1: how every screen reads and changes data. This app has no database client.
 * The operations are in api/_v1/, the rules in docs/BORROWER_API_SERVER.md.
 *
 *   const { data, error } = await api.get<Row[]>("/requests");
 *
 * Never throws. `error.message` is written for the borrower to read.
 */
import { apiFetch, ApiAuthError } from "./apiClient";

export type Answer<T> =
  | { data: T; error: null }
  | { data: null; error: { message: string; code: string } };

const SORRY = "Something went wrong. Please try again.";
const failed = (message: string, code: string) => ({ data: null, error: { message, code } });

async function call<T>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
  try {
    const res = await apiFetch(`/api/v1${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const answer = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: string; code?: string } | null;
    if (res.ok && answer?.ok) return { data: answer.data as T, error: null };
    return failed(answer?.error ?? SORRY, answer?.code ?? `HTTP_${res.status}`);
  } catch (e) {
    // "UNAUTHORIZED": refused by something in front of our API, which has no words for the borrower.
    if (e instanceof ApiAuthError) return e.code === "UNAUTHORIZED" ? failed(SORRY, `HTTP_${e.status}`) : failed(e.message, e.code);
    return failed("We couldn't reach Ficium. Check your connection and try again.", "OFFLINE");
  }
}

export const api = {
  get: <T>(path: string) => call<T>("GET", path),
  post: <T = null>(path: string, body?: unknown) => call<T>("POST", path, body),
  patch: <T = null>(path: string, body: unknown) => call<T>("PATCH", path, body),
  delete: (path: string) => call<null>("DELETE", path),
};

/** Sends a file to the place our API made for it. The link is good for that one place, once, for a short time. */
export async function sendFile(uploadUrl: string, file: File): Promise<boolean> {
  try {
    return (await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } })).ok;
  } catch {
    return false;
  }
}
