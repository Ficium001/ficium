/**
 * Our API: how every screen reads and changes data. This app has no database client.
 * The operations are in api/_v1/, the rules in docs/BORROWER_API_SERVER.md.
 *
 *   const { data, error } = await api.get<Row[]>("/requests");      // never throws
 *   const rows = need(await api.get<Row[]>("/requests"));           // throws, for react-query
 *
 * `error.message` is written for the borrower to read.
 */
import { apiFetch, ApiAuthError } from "./apiClient";

export type Answer<T> =
  | { data: T; error: null }
  | { data: null; error: { message: string; code: string } };

const SORRY = "Something went wrong. Please try again.";
const failed = (message: string, code: string) => ({ data: null, error: { message, code } });

async function call<T>(method: string, url: string, body?: unknown): Promise<Answer<T>> {
  try {
    const res = await apiFetch(url, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });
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
  get: <T>(path: string) => call<T>("GET", `/api/v1${path}`),
  post: <T = null>(path: string, body?: unknown) => call<T>("POST", `/api/v1${path}`, body),
  patch: <T = null>(path: string, body: unknown) => call<T>("PATCH", `/api/v1${path}`, body),
  delete: (path: string) => call<null>("DELETE", `/api/v1${path}`),
  /** A route outside /api/v1, by its whole path. It answers in the same shape. */
  route: <T>(method: "GET" | "POST", path: string, body?: unknown) => call<T>(method, path, body),
};

export class ApiError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

/**
 * The data, or an ApiError. Use it in every react-query `queryFn`: a failed load that comes back as an empty
 * list reads as "you have nothing" to the borrower, and stays in the cache as if it were true.
 */
export function need<T>({ data, error }: Answer<T>): T {
  if (error) throw new ApiError(error.message, error.code);
  return data as T;
}

/** Sends a file to the place our API made for it. The link is good for that one place, once, for a short time. */
export async function sendFile(uploadUrl: string, file: File): Promise<boolean> {
  try {
    return (await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } })).ok;
  } catch {
    return false;
  }
}
