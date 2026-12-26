/**
 * api/_kyc/scan.ts
 * ─────────────────────────────────────────────────────────────
 * Lightweight document-scan endpoint for the "Scan NIC" capture
 * flow. Used in two places:
 *   - Signup (RegisterIndividual.tsx) — pre-auth, no account yet.
 *     Prefills first/last name, sex, and date of birth on the
 *     signup form.
 *   - Onboarding KYC (Kyc.tsx) — authenticated. Prefills the
 *     document number field.
 *
 * Unlike verify.ts (which needs the ID + selfie + proof of address
 * together to run the full risk-scored pipeline), this endpoint
 * only needs the ID photo. Every field it returns is a pre-fill
 * suggestion only — always shown as editable, never trusted
 * silently — and the full verify pipeline still runs independently
 * at KYC submission time as the source of truth for identity.
 *
 * Auth: gate is "none" at the router (api/kyc.ts) since signup
 * calls have no session yet. This handler does its own *optional*
 * auth check instead: an authenticated caller is rate-limited by
 * user id (generous), an anonymous caller by IP hash (stricter,
 * since it's pre-account and easier to abuse).
 */

import { createHash } from "crypto";
import { detectText } from "./aws.js";
import { parseMrz, extractNic } from "./docExtract.js";
import { extractIdFields } from "./claudeVision.js";
import { supabaseRpc } from "./db.js";
import { setting } from "../_lib/appSettings.js";
import { requireUser } from "../_lib/auth.js";
import { Env } from "../_lib/env.js";
import { stageSignupScan } from "./signupId.js";

interface ScanInput {
  idB64?: string;
}

// Per-hour limits: app settings kyc.scan_limit_anon_per_hour / _user_per_hour.

function clientIp(req: any): string {
  const fwd = String(req.headers?.["x-forwarded-for"] ?? "");
  return fwd.split(",")[0].trim() || "unknown";
}

function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex");
}

/**
 * Check and record one attempt in a single DB call (kyc_scan_take): keyed by
 * client id when signed in, by hashed IP before sign-in. Fails closed: if the
 * limit can't be checked, the scan is refused. (The old direct table reads
 * and writes were refused by the DB and the errors swallowed, so the limit
 * never applied.)
 */
async function takeAttempt(ipHash: string, clientId: string | null): Promise<"ok" | "limited" | "unavailable"> {
  const r = await supabaseRpc<boolean>("kyc_scan_take", {
    p_ip_hash: ipHash, p_client: clientId,
    p_limit: clientId ? await setting("kyc.scan_limit_user_per_hour") : await setting("kyc.scan_limit_anon_per_hour"),
  });
  if (!r.ok || typeof r.data !== "boolean") return "unavailable";
  return r.data ? "ok" : "limited";
}

export async function scanHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!Env.awsAccessKeyId()) {
    return res.status(503).json({ error: "AWS credentials not configured" });
  }

  let input: ScanInput;
  try {
    input = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as ScanInput;
  } catch {
    return res.status(400).json({ error: "Invalid JSON body" });
  }
  if (!input?.idB64) return res.status(400).json({ error: "idB64 required" });

  // Optional auth: identify the caller if a valid token is present, but
  // never reject for missing/invalid one — signup has no session yet.
  let clientId: string | null = null;
  try {
    const user = await requireUser(req);
    clientId = user.id;
  } catch { /* anonymous caller — expected for signup-time scans */ }

  const ip = clientIp(req);

  const attempt = await takeAttempt(hashIp(ip), clientId);
  if (attempt === "limited") {
    return res.status(429).json({ error: "Too many scan attempts. Please wait a bit and try again, or enter your details manually." });
  }
  if (attempt === "unavailable") {
    return res.status(503).json({ error: "Scanning is unavailable right now. Please enter your details manually." });
  }

  try {
    const [text, claudeFields] = await Promise.all([
      detectText(input.idB64),
      extractIdFields(input.idB64),
    ]);

    // Document number: prefer the regex-matched Rekognition read (tighter
    // pattern match) over Claude's, falling back to Claude's or MRZ.
    let documentNumber: string | undefined;
    let documentType: "national_id" | "passport" = "national_id";
    let numberConfidence: "high" | "low" = "low";

    const nic = text ? extractNic(text) : { found: false as const };
    if (nic.found) {
      documentNumber   = nic.documentNumber;
      numberConfidence = nic.confidence!;
    } else {
      const mrz = text ? parseMrz(text) : { found: false, valid: false };
      if (mrz.found && mrz.docNumber) {
        documentNumber   = mrz.docNumber;
        documentType     = "passport";
        numberConfidence = mrz.valid ? "high" : "low";
      } else if (claudeFields.documentNumber) {
        documentNumber   = claudeFields.documentNumber;
        numberConfidence = claudeFields.confidence === "high" ? "high" : "low";
      }
    }

    const found = !!documentNumber || !!claudeFields.surname || !!claudeFields.firstName;
    if (!found) {
      return res.status(200).json({
        found: false,
        reason: "Couldn't read this ID clearly. Try a closer, well-lit, glare-free photo, or enter your details manually.",
      });
    }

    // Signup (no account yet): keep the photo so the KYC step can reuse it
    // instead of asking for the NIC again. Signed-in scans are uploaded by the
    // KYC form itself.
    const scanToken = clientId ? undefined : (await stageSignupScan(input.idB64)) ?? undefined;

    return res.status(200).json({
      found: true,
      scanToken,
      documentType,
      documentNumber,
      documentNumberConfidence: documentNumber ? numberConfidence : undefined,
      firstName:   claudeFields.firstName,
      lastName:    claudeFields.surname,
      sex:         claudeFields.sex,
      dateOfBirth: claudeFields.dateOfBirth,
      confidence:  claudeFields.confidence,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[kyc-scan] error:", msg);
    return res.status(500).json({ error: "The scan didn't work. Try again, or enter your details." });
  }
}
