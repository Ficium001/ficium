/**
 * api/_kyc/signupId.ts
 * ─────────────────────────────────────────────────────────────
 * Carries the NIC photo scanned at signup over to the KYC step, so the
 * borrower is not asked to scan it twice.
 *
 *   Signup (no account yet): scan.ts stores the photo it read at
 *     kyc-documents/_staging/<token>.jpg and returns the token. The signup form
 *     keeps it in the new account's metadata (kyc_scan_token).
 *   KYC step (signed in): ?action=signup-id moves that photo to
 *     kyc-documents/<uid>/id-signup-<token>.jpg, the borrower's own folder, and
 *     returns its path. The verify pipeline then treats it as any other upload.
 *
 * The token is a random UUID known only to the browser that scanned: it is
 * the claim ticket. A staged photo lives at most STAGING_TTL_HOURS; unclaimed
 * ones are purged by the next scans. Nothing here is trusted beyond "this is
 * the photo the borrower scanned": the full verification still runs on it.
 */

import { copyObject, listObjects, putObject, removeObjects } from "./storage.js";
import { setting } from "../_lib/appSettings.js";

const BUCKET = "kyc-documents";
const STAGING = "_staging";
/** Fallback; the live value is the app setting kyc.signup_photo_retention_hours. */
export const STAGING_TTL_HOURS = 72;
const ttlMs = async () => (await setting("kyc.signup_photo_retention_hours")) * 3600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DOC_NUMBER = /^[A-Z0-9]{4,40}$/;

export const isScanToken = (t: unknown): t is string => typeof t === "string" && UUID.test(t);

/** Stage a signup-time scan. Returns the claim token, or null if it could not be stored. */
export async function stageSignupScan(idB64: string): Promise<string | null> {
  const token = crypto.randomUUID();
  const bytes = Buffer.from(idB64, "base64");
  if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) return null;
  const ok = await putObject(BUCKET, `${STAGING}/${token}.jpg`, bytes, "image/jpeg");
  if (!ok) return null;
  void purgeExpiredStaging();
  return token;
}

/** Best-effort sweep of unclaimed staged photos older than the TTL. */
export async function purgeExpiredStaging(now = Date.now()): Promise<void> {
  const rows = await listObjects(BUCKET, STAGING, "", 100);
  if (!rows) return;
  const cutoff = now - (await ttlMs());
  const old = rows
    .filter((o) => o.created_at && Date.parse(o.created_at) < cutoff)
    .map((o) => `${STAGING}/${o.name}`);
  if (old.length) await removeObjects(BUCKET, old);
}

export type SignupId =
  | { found: true; idPath: string; documentNumber?: string; documentType?: "national_id" | "passport" }
  | { found: false };

/**
 * Move the signup scan into the user's folder (idempotent: a second call
 * returns the same path). `meta` is the signed-in user's own metadata.
 */
export async function claimSignupScan(uid: string, meta: Record<string, unknown>, now = Date.now()): Promise<SignupId> {
  const token = meta.kyc_scan_token;
  if (!isScanToken(token)) return { found: false };
  const dest = `${uid}/id-signup-${token}.jpg`;

  const extras = () => {
    const num = typeof meta.kyc_document_number === "string" ? meta.kyc_document_number.trim().toUpperCase() : "";
    const type: "passport" | "national_id" | undefined =
      meta.kyc_document_type === "passport" ? "passport" : meta.kyc_document_type === "national_id" ? "national_id" : undefined;
    return { documentNumber: DOC_NUMBER.test(num) ? num : undefined, documentType: type };
  };

  // Already claimed?
  const mine = await listObjects(BUCKET, uid, `id-signup-${token}`, 1);
  if (mine && mine.length > 0) return { found: true, idPath: dest, ...extras() };

  const staged = await listObjects(BUCKET, STAGING, token, 1);
  const row = staged?.find((o) => o.name === `${token}.jpg`);
  if (!row) return { found: false };
  if (!row.created_at || Date.parse(row.created_at) < now - (await ttlMs())) {
    await removeObjects(BUCKET, [`${STAGING}/${row.name}`]);
    return { found: false };
  }
  if (!(await copyObject(BUCKET, `${STAGING}/${row.name}`, BUCKET, dest))) return { found: false };
  await removeObjects(BUCKET, [`${STAGING}/${row.name}`]);
  return { found: true, idPath: dest, ...extras() };
}

/** ?action=signup-id (POST, signed in). */
export async function signupIdHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const uid = String(req.authUserId ?? "");
  if (!uid) return res.status(401).json({ error: "Sign in required" });
  const meta = (req.authUserMetadata ?? {}) as Record<string, unknown>;
  try {
    return res.status(200).json(await claimSignupScan(uid, meta));
  } catch (e) {
    console.error("[kyc-signup-id]", e instanceof Error ? e.message : e);
    return res.status(200).json({ found: false });
  }
}
