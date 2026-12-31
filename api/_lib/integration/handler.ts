/**
 * Integration contract v1, borrower side. Mounted on api/internal.ts:
 *
 *   POST /api/internal?op=events    inbound events from the institution app
 *                                   (I2B signature, validated, institution-only).
 *                                   &bank=<name>: from that bank's own copy, signed with its key
 *   POST /api/internal?op=admin-sync  change from the app admin site (ADMIN_SYNC signed)
 *   POST /api/internal?op=admin-kyc   KYC review queue reads for the app admin site (ADMIN_SYNC signed)
 *   POST /api/internal?op=admin-clients  borrower lookup for the app admin site (ADMIN_SYNC signed)
 *   POST /api/internal?op=admin-app   mobile app versions in use, for the app admin site (ADMIN_SYNC signed)
 *   POST /api/internal?op=dispatch  send pending outbox rows (B2I signed).
 *                                      Triggered every minute by pg_cron.
 *                                      Auth: Authorization: Bearer <CRON_SECRET>
 *
 * Inert until INTEGRATION_* env vars are set. Never uses APP_SERVICE_SECRET.
 */
import { timingSafeEqual } from "node:crypto";
import { getServiceDb } from "../db.js";
import { Env } from "../env.js";
import { dispatchOnce, receive } from "./core.js";
import { appliers, outboxStore } from "./supabase.js";
import { bankApi, ownCopies, sharedApi, SHARED, type BankApi } from "./banks.js";
import { receiveAdminSync } from "./admin-sync.js";
import { LINK_TTL_S, receiveAdminKyc } from "./admin-kyc.js";
import { receiveAdminClients } from "./admin-clients.js";
import { receiveAdminApp } from "./admin-app.js";
import { adminSnapshot, traffic } from "../api-traffic.js";

/** True when this request is for the integration channel, not a legacy action. */
export function isIntegrationRequest(req: { url?: string }): boolean {
  const op = new URL(req.url ?? "", "http://localhost").searchParams.get("op");
  return op === "events" || op === "dispatch" || op === "admin-sync" || op === "admin-kyc" || op === "admin-clients" || op === "admin-app";
}

async function readRaw(req: AsyncIterable<Buffer | string>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks);
}

function bearerOk(header: string | undefined, secret: string): boolean {
  if (!secret || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const joined = new Set<string>();
/** A bank new in the settings starts receiving, first with the requests that are open now. Once per process. */
async function joinBanks(db: ReturnType<typeof getServiceDb>, banks: Pick<BankApi, "name" | "country">[]): Promise<void> {
  for (const { name, country } of banks.filter((b) => !joined.has(b.name))) {
    const { data, error } = await db.rpc("integration_add_bank_api", { p_bank: name, ...(country && { p_country: country }) });
    if (error) throw new Error(`add_bank_api: ${error.message}`);
    if (Number(data) > 0) console.log(JSON.stringify({ evt: "bank_api_joined", bank: name, events: data }));
    joined.add(name);
  }
}

export async function handleIntegration(req: any, res: any): Promise<void> {
  const params = new URL(req.url ?? "", "http://localhost").searchParams;
  const op = params.get("op");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  if (op === "events") {
    const raw = await readRaw(req);
    // Who it says it is only picks the key: the signature proves it.
    const bank = params.get("bank") ?? SHARED;
    const result = await receive(
      raw,
      String(req.headers["ficium-signature"] ?? ""),
      bankApi(bank)?.verifyKeys ?? [],
      appliers(getServiceDb(), bank),
    );
    return res.status(result.status).json(result.body);
  }

  if (op === "admin-sync") {
    const raw = await readRaw(req);
    const db = getServiceDb();
    const result = await receiveAdminSync(raw, String(req.headers["ficium-signature"] ?? ""), Env.adminSyncVerifyKeys(),
      async (e) => {
        const { data, error } = await db.rpc("admin_sync_apply", {
          p_event_id: e.event_id, p_topic: e.topic, p_aggregate_type: e.aggregate_type,
          p_aggregate_id: e.aggregate_id, p_version: e.aggregate_version, p_payload: e.payload,
        });
        if (error) throw new Error(`admin_sync_apply: ${error.message}`);
        return String(data);
      });
    return res.status(result.status).json(result.body);
  }

  if (op === "admin-kyc") {
    const raw = await readRaw(req);
    const db = getServiceDb();
    const result = await receiveAdminKyc(raw, String(req.headers["ficium-signature"] ?? ""), Env.adminSyncVerifyKeys(), {
      list: async () => {
        const { data, error } = await db.rpc("admin_kyc_cases", { p_limit: 200 });
        if (error) throw new Error(`admin_kyc_cases: ${error.message}`);
        return (data ?? []) as unknown[];
      },
      getCase: async (id) => {
        const { data, error } = await db.rpc("admin_kyc_case", { p_submission: id });
        if (error) throw new Error(`admin_kyc_case: ${error.message}`);
        return (data ?? null) as Record<string, unknown> | null;
      },
      signLink: async (path) => {
        const { data, error } = await db.storage.from("kyc-documents").createSignedUrl(path, LINK_TTL_S);
        if (error) { console.error("[admin-kyc] sign failed", error.message); return null; }
        return data?.signedUrl ?? null;
      },
    });
    res.setHeader?.("Cache-Control", "no-store");
    return res.status(result.status).json(result.body);
  }

  if (op === "admin-clients") {
    const raw = await readRaw(req);
    const db = getServiceDb();
    const result = await receiveAdminClients(raw, String(req.headers["ficium-signature"] ?? ""), Env.adminSyncVerifyKeys(), {
      search: async (q) => {
        const { data, error } = await db.rpc("admin_client_search", { p_q: q, p_limit: 25 });
        if (error) throw new Error(`admin_client_search: ${error.message}`);
        return (data ?? []) as unknown[];
      },
      get: async (id) => {
        const { data, error } = await db.rpc("admin_client_summary", { p_client_id: id });
        if (error) throw new Error(`admin_client_summary: ${error.message}`);
        return (data ?? null) as Record<string, unknown> | null;
      },
    });
    res.setHeader?.("Cache-Control", "no-store");
    return res.status(result.status).json(result.body);
  }

  if (op === "admin-app") {
    const raw = await readRaw(req);
    const db = getServiceDb();
    const result = await receiveAdminApp(raw, String(req.headers["ficium-signature"] ?? ""), Env.adminSyncVerifyKeys(), {
      stats: async () => {
        const { data, error } = await db.rpc("admin_app_release_stats");
        if (error) throw new Error(`admin_app_release_stats: ${error.message}`);
        return (data ?? {}) as Record<string, unknown>;
      },
      traffic: () => adminSnapshot(db),
      marketplace: async (days) => {
        const { data, error } = await db.rpc("admin_marketplace_stats", { p_days: days });
        if (error) throw new Error(`admin_marketplace_stats: ${error.message}`);
        return (data ?? {}) as Record<string, unknown>;
      },
      faqs: async () => {
        const { data, error } = await db.rpc("admin_faq_stats");
        if (error) throw new Error(`admin_faq_stats: ${error.message}`);
        return (data ?? {}) as Record<string, unknown>;
      },
      offers: async (days, post) => {
        const { data, error } = await db.rpc("admin_offer_post_stats", { p_days: days, p_post: post });
        if (error) throw new Error(`admin_offer_post_stats: ${error.message}`);
        return (data ?? {}) as Record<string, unknown>;
      },
    });
    res.setHeader?.("Cache-Control", "no-store");
    return res.status(result.status).json(result.body);
  }

  if (op === "dispatch") {
    if (!bearerOk(req.headers.authorization, Env.cronSecret())) return res.status(401).json({ error: "Unauthorized" });
    const db = getServiceDb();
    const own = ownCopies();
    const receivers = [sharedApi(), ...own].filter((b) => b !== null && b.eventsUrl && b.eventsKey) as typeof own;
    if (!receivers.length) return res.status(503).json({ error: "integration_disabled" });
    await joinBanks(db, own);
    // Side by side: a bank that is slow or down keeps nobody waiting.
    const runs = await Promise.allSettled(receivers.map((b) => dispatchOnce(outboxStore(db, b.name), fetch, b.eventsUrl, b.eventsKey, 20, {
      isPaused: () => traffic.paused("integration.events_out"),
      timer: () => traffic.start("integration.events_out"),
    })));
    await traffic.flushIfDue();
    const counts: Record<string, number> = { delivered: 0, pending: 0, dead: 0 };
    let failed: unknown = null;
    runs.forEach((r, i) => {
      if (r.status === "fulfilled") for (const [k, n] of Object.entries(r.value)) counts[k] = (counts[k] ?? 0) + n;
      else { failed = r.reason; console.error("[integration] dispatch", receivers[i].name, r.reason); }
    });
    if (failed) throw failed;
    return res.status(200).json(counts);
  }

  return res.status(404).json({ error: "Unknown op" });
}
