/**
 * The borrower API, /api/v1: what every operation shares.
 *
 * The app talks to this API and never to the database. An operation names the rows and columns it
 * uses and checks what it is sent. It then asks the database AS THE BORROWER, with the token the app
 * sent: Postgres checks that token and applies its row rules as always. So there are two locks, and an
 * operation with a mistake in it still cannot show or change somebody else's data. The service key is
 * used for one thing: to ask the database for the key that shows a call comes from this API.
 *
 *   GET    reads        POST   creates or does something
 *   PATCH  changes      DELETE removes
 *
 * Answers: { ok: true, data } or { ok: false, error, code }. `error` is for the borrower to read.
 */
import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";
import { createClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { bearerToken } from "../_lib/auth.js";
import { handleCors } from "../_lib/cors.js";
import { getServiceDb, type ServiceDb } from "../_lib/db.js";
import { Env } from "../_lib/env.js";
import { Response } from "../_lib/response.js";
import { createFloodGuard } from "./flood.js";

export type Db = ServiceDb;

export const PREFIX = "/api/v1";

/** A refusal the borrower should read. */
export class Refusal extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface Call<I> {
  /** The database, as this borrower (as nobody, when signed out). */
  db: Db;
  /**
   * The borrower's id, as their token says. The token itself is checked by the database on every
   * query, so use this only in queries on `db`, never with another key.
   */
  me: string;
  /** What the path named, e.g. { id } for /requests/:id. Always UUIDs. */
  params: Record<string, string>;
  input: I;
  device: "mobile" | "tablet" | "desktop";
  /**
   * The caller's IP address for the activity log, or null. Taken only from Cloudflare's
   * CF-Connecting-IP and only when TRUST_CF_CONNECTING_IP=true (public networking off, so only
   * Cloudflare can reach us); any other header can be written by the caller.
   */
  ip: string | null;
}

export interface Operation {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  /** e.g. "/requests/:id". A `:name` matches a UUID and nothing else. */
  path: string;
  /** Answers people who are not signed in too. */
  open?: true;
  /** What it accepts: the query string of a GET or DELETE, the JSON body of the others. */
  input?: z.ZodType;
  run(call: Call<any>): Promise<unknown>;
}

/** An operation, with `input` typed from its schema. */
export function operation<S extends z.ZodType>(
  o: Omit<Operation, "input" | "run"> & { input?: S; run(call: Call<z.output<S>>): Promise<unknown> },
): Operation {
  return o;
}

/* ---------- The database, as the borrower ---------- */

/** The database answers this API only (migration only_our_api): every call carries its key. Null when it asks for none. */
let ourKey: Promise<string | null> | undefined;
const readOurKey = async (): Promise<string | null> => {
  const { data } = await getServiceDb().rpc("our_api_key");
  return typeof data === "string" ? data : null;
};

/** fetch, with the key. Refused? Then the key is new: read it, and ask once more. */
async function withOurKey(input: any, init: RequestInit = {}): Promise<globalThis.Response> {
  if (!String(input).includes("/rest/v1/")) return fetch(input, init); // file links need none
  const ask = async () => {
    const headers = new Headers(init.headers);
    const key = await (ourKey ??= readOurKey().catch(() => null));
    if (key) headers.set("x-ficium-key", key);
    return fetch(input, { ...init, headers });
  };
  const first = await ask();
  if (first.status !== 403) return first;
  const { code } = (await first.clone().json().catch(() => ({}))) as { code?: string };
  if (code !== "PT403") return first;
  ourKey = undefined;
  return ask();
}

export function borrowerDb(token: string | null): Db {
  const url = Env.supabaseUrl();
  const key = Env.supabasePublishableKey();
  if (!url || !key) throw new Refusal(503, "NOT_CONFIGURED", SORRY);
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: withOurKey, headers: { "x-ficium-source": "borrower-api", ...(token && { Authorization: `Bearer ${token}` }) } },
  }) as Db;
}

interface DbError { message: string; code?: string; hint?: string | null; status?: number | string; statusCode?: string }

/** A failed query, on its way to `answerFor`. */
class DbFailure extends Error {
  readonly from: DbError;
  constructor(from: DbError) {
    super(from.message);
    this.from = from;
  }
}

/** What a query returned; throws when it failed. */
export function got(result: { data: any; error: DbError | null }): any {
  if (result.error) throw new DbFailure(result.error);
  return result.data;
}

/* ---------- Refusals ---------- */

const SORRY = "Something went wrong. Please try again.";
const SIGN_IN = "Your session has ended. Sign in again.";

/** What a failed query means for the borrower. Our own rules speak for themselves; Postgres's never do. */
export function answerFor(e: DbError): { status: number; code: string; error: string } {
  const code = e.code ?? "";
  if (/^PGRST30[0-3]$/.test(code) || /jwt|exp" claim/i.test(e.message)) return { status: 401, code: "SESSION_ENDED", error: SIGN_IN };
  if (e.hint === "kyc_required") return { status: 403, code: "KYC_REQUIRED", error: e.message };
  if (e.hint === "income_required") return { status: 403, code: "INCOME_REQUIRED", error: e.message };
  // Raised by our own functions and triggers, in words meant for the borrower.
  if (code === "P0001" || code === "22023") return { status: 422, code: "REFUSED", error: e.message };
  if (code === "42501") return { status: 403, code: "NOT_ALLOWED", error: "You can't change this." };
  if (code === "23505") return { status: 409, code: "ALREADY_THERE", error: "This is already there." };
  if (/^2[23]/.test(code)) return { status: 422, code: "NOT_VALID", error: "Some of these details aren't valid. Check them and try again." };
  return { status: 502, code: "DATABASE", error: SORRY };
}

/* ---------- Routing ---------- */

const UUID = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";

function compile(o: Operation) {
  return { ...o, pattern: new RegExp(`^${o.path.replace(/:([a-zA-Z]+)/g, `(?<$1>${UUID})`)}$`) };
}

/** Who a token says it is, unchecked: the database checks it. Null when it isn't a token at all. */
export function subjectOf(token: string | null): string | null {
  try {
    const sub = (JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString("utf8")) as { sub?: unknown }).sub;
    return typeof sub === "string" && new RegExp(`^${UUID}$`).test(sub) ? sub : null;
  } catch {
    return null;
  }
}

export function ipOf(headers: IncomingHttpHeaders): string | null {
  if (process.env.TRUST_CF_CONNECTING_IP !== "true") return null;
  const cf = headers["cf-connecting-ip"];
  return typeof cf === "string" && isIP(cf) ? cf : null;
}

function deviceOf(userAgent: unknown): Call<unknown>["device"] {
  const ua = String(userAgent ?? "");
  if (/tablet|ipad|playbook|silk/i.test(ua)) return "tablet";
  return /mobile|iphone|ipod|android|blackberry|mini|windows\sce|palm/i.test(ua) ? "mobile" : "desktop";
}

export function createHandler(operations: readonly Operation[]) {
  const table = operations.map(compile);
  const flood = createFloodGuard();

  return async function handler(req: any, res: any): Promise<void> {
    if (handleCors(req, res)) return;

    const path = new URL(req.url ?? "/", "http://localhost").pathname.slice(PREFIX.length).replace(/\/+$/, "");
    const here = table.filter((o) => o.pattern.test(path));
    if (here.length === 0) return Response.error(res, "Not found", 404, "NOT_FOUND");
    const op = here.find((o) => o.method === req.method);
    if (!op) return Response.methodNotAllowed(res, here.map((o) => o.method));

    const token = bearerToken(req);
    const me = subjectOf(token);
    if (!me && !op.open) return Response.error(res, SIGN_IN, 401, token ? "SESSION_ENDED" : "NO_TOKEN");

    const wait = flood(me ?? String(req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? ""));
    if (wait > 0) {
      res.setHeader("Retry-After", String(wait));
      return Response.error(res, "Too many requests. Wait a moment and try again.", 429, "TOO_MANY");
    }

    try {
      let input: unknown;
      if (op.input) {
        const sent = op.input.safeParse(op.method === "GET" || op.method === "DELETE" ? req.query : (req.body ?? {}));
        if (!sent.success) {
          const first = sent.error.issues[0];
          throw new Refusal(422, "NOT_VALID", `Check ${first.path.join(".") || "what you entered"}: ${first.message}`);
        }
        input = sent.data;
      }
      const data = await op.run({
        db: borrowerDb(op.open ? null : token),
        me: me ?? "",
        params: { ...op.pattern.exec(path)!.groups },
        input,
        device: deviceOf(req.headers["user-agent"]),
        ip: ipOf(req.headers),
      });
      return Response.ok(res, data ?? null);
    } catch (e) {
      if (e instanceof Refusal) return Response.error(res, e.message, e.status, e.code);
      if (e instanceof DbFailure) {
        const a = answerFor(e.from);
        if (a.status >= 500) logFailure(res, op, e.from.code ?? "", e.from.message);
        return Response.error(res, a.error, a.status, a.code);
      }
      throw e; // server/index.ts logs it and answers 500 (400 for a body that isn't JSON)
    }
  };
}

/** For us, never for the borrower: which operation failed, and how. No values, no names. */
function logFailure(res: any, op: Operation, code: string, message: string): void {
  console.error(JSON.stringify({
    level: "error", msg: "v1_failed", op: `${op.method} ${op.path}`, code,
    error: message.slice(0, 200), requestId: res.getHeader?.("X-Request-Id"),
  }));
}
