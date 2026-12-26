/**
 * api/kyc-verify.ts — Enterprise KYC Pipeline v3
 *
 * TIER 1 — Core biometric + document checks
 *   1. DetectText on ID → OCR (doc number, DOB, name, country, expiry)
 *   2. DetectFaces on selfie → count + confidence
 *   3. CompareFaces (selfie vs ID) → face match %
 *   4. DetectFaces on ID doc → confirm face on document
 *   5. DetectLabels on selfie → spoof detection
 *   6. DetectText on POA → address cross-check
 *   7. MRZ parse + checksum validation
 *
 * TIER 2 — Fraud signals
 *   8. Velocity check (>3 in 24h)
 *   9. Document reuse (same doc number on another account)
 *   10. Duplicate face search (Rekognition face collection)
 *
 * TIER 3 — ML + AI
 *   11. Document classification (DetectLabels on ID)
 *   12. Claude AI reasoning on OCR text — catches subtle inconsistencies
 *
 * POST-VERIFY
 *   13. Index verified face into collection (on clean pass)
 */

import {
  detectText, detectFaces, detectLabels, compareFaces, searchFaceCollection, indexFace,
  type RekLabel, type FaceCollectionResult,
} from "./aws.js";
import { parseMrz } from "./docExtract.js";
import { supabaseQuery, supabaseRpc } from "./db.js";
import { copyObject } from "./storage.js";
import { appSettings } from "../_lib/appSettings.js";
import { Env } from "../_lib/env.js";
import { traffic } from "../_lib/api-traffic.js";
import { MODELS } from "../_lib/models.js";

const getEnv = (k: string) => (globalThis as any).process?.env?.[k] ?? "";

/* ── Supabase helpers (see ./db.ts) ────────────────────────── */

export interface KycCheckSettings {
  ai_analysis: boolean; face_match: boolean; duplicate_face: boolean;
  ocr_name_match: boolean; proof_of_address: boolean; velocity_check: boolean;
  document_reuse: boolean; liveness_check: boolean; mrz_validation: boolean;
  permit_check: boolean;
  // Field rules (admin-set): which fields the borrower must supply.
  req_proof_of_address: boolean; req_address_line1: boolean; req_city: boolean;
  req_postal_code: boolean; req_permit: boolean;
}
const DEFAULT_SETTINGS: KycCheckSettings = {
  ai_analysis: true, face_match: true, duplicate_face: true,
  ocr_name_match: true, proof_of_address: true, velocity_check: true,
  document_reuse: true, liveness_check: true, mrz_validation: true,
  permit_check: true,
  req_proof_of_address: false, req_address_line1: true, req_city: true,
  req_postal_code: false, req_permit: true,
};
async function loadKycSettings(): Promise<KycCheckSettings> {
  try {
    const rows = await supabaseQuery("kyc_settings?id=eq.1&select=*&limit=1");
    if (rows.length > 0) return { ...DEFAULT_SETTINGS, ...(rows[0] as KycCheckSettings) };
  } catch { /* fall through to defaults */ }
  return DEFAULT_SETTINGS;
}

// Velocity and document reuse come from kyc_server_context (service_role has no
// table rights on kyc_submissions; the old direct reads were refused and
// silently counted nothing).
interface ServerContext { full_name: string | null; attempts_24h: number; document_reused: boolean }

/* ── Claude AI reasoning ────────────────────────────────────── */

interface AiAnalysis {
  /** It couldn't be done, so `suspicious: false` says nothing. */
  ran?:          false;
  suspicious:    boolean;
  confidence:    "high" | "medium" | "low";
  flags:         string[];
  summary:       string;
}

async function claudeAnalyzeOcr(
  idText: string, poaText: string,
  input: { documentNumber?: string; dateOfBirth?: string; country?: string; fullName?: string; city?: string; nationality?: string; residenceStatus?: string; sameNationalityResidence?: boolean },
  idB64?: string,
  residency?: { nationality?: string; residenceStatus?: string; sameNationalityResidence?: boolean }
): Promise<AiAnalysis> {
  const apiKey = getEnv("ANTHROPIC_API_KEY");
  if (!apiKey) return { ran: false, suspicious: false, confidence: "low", flags: [], summary: "AI analysis unavailable" };

  const textPrompt = `KYC fraud check. User: name=${input.fullName??'?'} doc=${input.documentNumber??'?'} dob=${input.dateOfBirth??'?'} country=${input.country??'?'} city=${input.city??'?'}
ID OCR: ${idText.slice(0,250)}
POA OCR: ${poaText.slice(0,150)}
Also assess the ID document image for: tampering, fake/printed document, uneven fonts, photo substitution, glare obscuring fields, or poor quality that prevents verification.
Residency: status=${residency?.residenceStatus??'citizen'} nationality=${residency?.nationality??input.country??'?'} sameAsResidence=${residency?.sameNationalityResidence??true}
Check for name/doc/dob mismatches, nationality inconsistencies, and fraud. Reply ONLY JSON (no markdown): {"suspicious":false,"confidence":"high","flags":[],"summary":"one sentence"}`;

  // Build message content — include ID image if available
  const userContent: unknown[] = idB64
    ? [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: idB64 } },
        { type: "text",  text: textPrompt },
      ]
    : [{ type: "text", text: textPrompt }];

  try {
    const r = await traffic.fetch("kyc.vision_out")("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type":      "application/json",
        "x-api-key":         apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model:      MODELS.documents,
        max_tokens: 300,
        messages:   [{ role: "user", content: userContent }],
      }),
    });
    if (!r.ok) {
      const errBody = await r.text();
      throw new Error(`Anthropic API ${r.status}: ${errBody.slice(0, 200)}`);
    }
    const data = await r.json() as { content: Array<{ type: string; text: string }> };
    const text = data.content.find(c => c.type === "text")?.text ?? "{}";
    return JSON.parse(text.replace(/```json|```/g, "").trim()) as AiAnalysis;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[kyc-verify] Claude AI error:", msg);
    return { ran: false, suspicious: false, confidence: "low", flags: [], summary: `AI error: ${msg}` };
  }
}

/* ── MRZ parsing (see ./docExtract.ts) ─────────────────────── */

/* ── DOB matching ───────────────────────────────────────────── */

function dobFound(text: string, dob: string): boolean {
  const t = text.toLowerCase();
  const [y, m, d] = dob.split("-");
  const my = parseInt(m, 10).toString();
  const md = parseInt(d, 10).toString();
  const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
  const mn = MONTHS[parseInt(m, 10) - 1];
  return [
    `${d}/${m}/${y}`,`${d}-${m}-${y}`,`${d} ${m} ${y}`,`${md}/${m}/${y}`,`${md}-${m}-${y}`,
    `${m}/${d}/${y}`,`${m}-${d}-${y}`,`${m} ${d} ${y}`,`${my}/${d}/${y}`,`${my}-${d}-${y}`,
    `${y}-${m}-${d}`,`${y}/${m}/${d}`,`${y.slice(2)}${m}${d}`,
    `${md} ${mn} ${y}`,`${d} ${mn} ${y}`,`${mn} ${md}, ${y}`,`${mn} ${d}, ${y}`,
  ].some(v => t.includes(v));
}

/* ── Spoof detection ────────────────────────────────────────── */

function scoreSpoofFromLabels(labels: RekLabel[]): { penalty: number; flag: string | null } {
  const hard = ["monitor","screen","display","television","computer monitor","laptop","tablet","ipad","smartphone"];
  const soft = ["paper","poster","printed","printout","newspaper"];
  for (const l of labels) {
    const n = l.Name.toLowerCase();
    if (hard.some(k => n.includes(k)) && l.Confidence >= 75) return { penalty: 40, flag: `Digital spoof: ${l.Name} (${l.Confidence.toFixed(0)}%)` };
    if (soft.some(k => n.includes(k)) && l.Confidence >= 85) return { penalty: 20, flag: `Printed photo: ${l.Name} (${l.Confidence.toFixed(0)}%)` };
  }
  return { penalty: 0, flag: null };
}

/* ── Name match ─────────────────────────────────────────────── */

function nameMatchScore(text: string, name?: string): number {
  if (!name) return 100;
  const t = text.toLowerCase();
  const parts = name.toLowerCase().trim().split(/\s+/);
  return Math.round(parts.filter(p => p.length > 1 && t.includes(p)).length / parts.length * 100);
}

/* ── POA OCR ────────────────────────────────────────────────── */

function scorePoaOcr(text: string, city?: string, addr?: string): { penalty: number; flags: string[] } {
  const t = text.toLowerCase();
  const flags: string[] = [];
  let p = 0;
  if (city && !t.includes(city.toLowerCase())) { p += 10; flags.push("City not found in proof of address"); }
  if (addr) {
    const fw = addr.toLowerCase().split(" ")[0];
    if (fw.length > 2 && !t.includes(fw)) { p += 10; flags.push("Address not found in proof of address"); }
  }
  return { penalty: p, flags };
}

/* ── Doc classification ─────────────────────────────────────── */

function classifyIdDocument(labels: RekLabel[], idConfidenceMin = 70): { isIdDoc: boolean; confidence: number } {
  const kw = ["passport","identity document","id card","driving license","driver's license","document","card","text"];
  const m  = labels.filter(l => kw.some(k => l.Name.toLowerCase().includes(k)));
  if (!m.length) return { isIdDoc: false, confidence: 0 };
  const best = Math.max(...m.map(l => l.Confidence));
  return { isIdDoc: best >= idConfidenceMin, confidence: best };
}

/* ── Input type ─────────────────────────────────────────────── */

export interface KycInput {
  clientId?:       string;   // ignored from the body: always the signed-in user
  documentType?:   string;
  addressLine2?:   string;
  postalCode?:     string;
  // Where the borrower's files are stored (kyc-documents/<uid>/...). When present,
  // the server records the outcome; the browser never writes KYC status itself.
  idPath?:         string;
  selfiePath?:     string;
  poaPath?:        string;
  permitPath?:     string;
  fullName?:       string;
  documentNumber?: string;
  dateOfBirth?:    string;
  country?:        string;
  city?:           string;
  addressLine1?:   string;
  idB64:           string;
  selfieB64:       string;
  poaB64?:         string;
  poaMimeType?:    string;
  poaFileName?:    string;
  nationality?:        string;
  residenceStatus?:    string;
  sameNationalityResidence?: boolean;
  permitB64?:          string;
}

/* ── Recording (server-side only) ───────────────────────────── */

/** The submission (every outcome, for the AML record) and, unless rejected, the
 *  borrower's KYC status, via kyc_record_outcome (server-only). */
async function recordOutcome(
  uid: string, input: KycInput, status: "verified" | "pending_review" | "rejected",
  r: { referenceId: string; riskScore: number; flags: string[]; details: any; faceMatchScore: number; nm: number | null; mrz: any },
): Promise<string | null> {
  const { ok, data } = await supabaseRpc<string>("kyc_record_outcome", {
    p_client: uid,
    p_status: status,
    p_submission: {
      provider:              "inhouse_aws",
      reference_id:          r.referenceId,
      risk_score:            r.riskScore,
      flags:                 r.flags,
      details:               r.details,
      mrz_valid:             r.mrz?.found ? r.mrz.valid : null,
      face_match_score:      r.faceMatchScore >= 0 ? r.faceMatchScore : null,
      name_match_score:      r.nm,
      document_expired:      r.mrz?.found ? r.mrz.expired ?? null : null,
      document_type:         input.documentType ?? null,
      document_number:       input.documentNumber ?? null,
      id_document_path:      input.idPath,
      selfie_path:           input.selfiePath,
      proof_of_address_path: input.poaPath,
      permit_path:           input.permitPath ?? null,
      nationality:           input.nationality ?? null,
      residence_status:      input.residenceStatus ?? null,
      same_nationality_residence: input.sameNationalityResidence ?? true,
    },
    p_profile: {
      date_of_birth:    input.dateOfBirth ?? null,
      address_line_1:   input.addressLine1 ?? null,
      address_line_2:   input.addressLine2 ?? "",
      city:             input.city ?? null,
      postal_code:      input.postalCode ?? "",
      country:          input.country ?? null,
      nationality:      input.nationality ?? "",
      residence_status: input.residenceStatus ?? "",
    },
  });
  return ok && typeof data === "string" ? data : null;
}

/* ── Field rules (server-enforced; the form only mirrors them) ─ */

const blank = (v: unknown) => typeof v !== "string" || v.trim() === "";

/** The first missing mandatory field, as a message for the borrower, or null. */
export function missingRequired(input: KycInput, cfg: KycCheckSettings): string | null {
  if (blank(input.documentNumber)) return "Please enter your document number.";
  if (blank(input.dateOfBirth))    return "Please enter your date of birth.";
  if (cfg.req_address_line1 && blank(input.addressLine1)) return "Please enter your address.";
  if (cfg.req_city          && blank(input.city))         return "Please enter your city.";
  if (cfg.req_postal_code   && blank(input.postalCode))   return "Please enter your postal code.";
  if (cfg.req_proof_of_address && !input.poaB64)          return "Please upload a proof of address document.";
  const needsPermit = input.residenceStatus === "work_permit" || input.residenceStatus === "student_permit";
  if (cfg.req_permit && needsPermit && !input.permitB64)  return "Please upload your work or student permit.";
  return null;
}

/* ── Vault copies (read-only, filed after a non-rejected submission) ─ */

const ID_VAULT_TYPE: Record<string, string> = {
  national_id: "nic", passport: "passport", drivers_license: "driving_licence", other: "other",
};

/**
 * Put the ID, proof of address and permit in the borrower's vault as locked
 * copies under documents/<uid>/kyc/<submission>/. Best-effort: verification is
 * already recorded, so a failure here is logged, never shown as a failed KYC.
 * The selfie is biometric and is never copied.
 */
/**
 * Only a file in the borrower's own kyc-documents folder may be copied. The
 * paths come from the browser and the copy runs with the service key, so
 * without this a borrower could name someone else's ID and get it filed in
 * their own vault.
 */
export function ownKycPath(uid: string, path: unknown): path is string {
  return typeof path === "string" && path.startsWith(`${uid}/`) && !path.includes("..")
    && !path.includes("//") && !path.includes("\\") && path.length <= 300;
}

export type KycFiles = { documentType?: string | null; idPath?: string | null; poaPath?: string | null; permitPath?: string | null };

/** Returns how many documents were newly filed. */
export async function fileKycInVault(uid: string, submissionId: string, input: KycFiles): Promise<number> {
  const items: { path?: string | null; docType: string; label: string }[] = [
    { path: input.idPath,     docType: ID_VAULT_TYPE[input.documentType ?? ""] ?? "other", label: "Identity document" },
    { path: input.poaPath,    docType: "proof_of_address", label: "Proof of address" },
    { path: input.permitPath, docType: "residence_permit", label: "Residence permit" },
  ];
  const docs: Record<string, unknown>[] = [];
  for (const it of items) {
    if (!it.path) continue;
    if (!ownKycPath(uid, it.path)) {
      console.warn("[kyc-vault] refused a path outside the borrower's folder", { submissionId });
      continue;
    }
    const ext = (it.path.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
    const dest = `${uid}/kyc/${submissionId}/${it.docType}.${ext}`;
    if (!(await copyObject("kyc-documents", it.path, "documents", dest))) continue;
    docs.push({
      doc_type: it.docType, storage_path: dest, file_name: `${it.label} (KYC).${ext}`,
      mime_type: ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : "image/jpeg",
    });
  }
  if (docs.length === 0) return 0;
  const r = await supabaseRpc<number>("kyc_vault_file", { p_client: uid, p_submission: submissionId, p_docs: docs });
  if (!r.ok) console.error("[kyc-vault] filing failed", { submissionId });
  return r.ok && typeof r.data === "number" ? r.data : 0;
}

/* ── Handler ────────────────────────────────────────────────── */
export async function verifyHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!Env.awsAccessKeyId())
    return res.status(503).json({ error: "AWS credentials not configured" });

  // Parse body — Vercel may pass it as a string if Content-Type header is missing
  let input: KycInput;
  try {
    input = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as KycInput;
  } catch {
    return res.status(400).json({ error: "Invalid JSON body" });
  }
  if (!input || !input.idB64 || !input.selfieB64)
    return res.status(400).json({ ok: false, reason: "Add a photo of your ID and a selfie." });

  // Act for the signed-in user only. The body's clientId and fullName are not
  // trusted: velocity, duplicate-face and document-reuse checks key on the id,
  // and the ID must match the name on the borrower's own record.
  const uid = String(req.authUserId ?? "");
  if (!uid) return res.status(401).json({ error: "Sign in required" });
  input.clientId = uid;
  const cfg = await loadKycSettings();
  // Thresholds set in the app admin site (raising one needs a second admin).
  const limits = await appSettings();
  const missing = missingRequired(input, cfg);
  if (missing) return res.status(400).json({ ok: false, reason: missing });
  const ctxRes = await supabaseRpc<ServerContext>("kyc_server_context", {
    p_client: uid, p_document_number: input.documentNumber ?? null,
  });
  if (!ctxRes.ok || !ctxRes.data) {
    return res.status(503).json({ ok: false, reason: "Verification is temporarily unavailable. Nothing was saved. Please try again shortly." });
  }
  const ctx = ctxRes.data;
  input.fullName = ctx.full_name ?? undefined;
  const paths = [input.idPath, input.selfiePath, input.poaPath, input.permitPath].filter(Boolean) as string[];
  const records = Boolean(input.idPath && input.selfiePath && (input.poaPath || !input.poaB64));
  if (paths.some((p) => !p.startsWith(`${uid}/`) || p.includes(".."))) {
    return res.status(400).json({ error: "Documents must be your own uploads" });
  }

  const poaIsPdf    = (input.poaMimeType ?? "").includes("pdf") || (input.poaFileName ?? "").endsWith(".pdf");
  const referenceId = `aws-${Date.now()}`;

  try {
    console.log("[kyc-verify] start", { clientId: input.clientId, hasPermit: !!input.permitB64, residenceStatus: input.residenceStatus });
    // ── Run all AWS + fraud checks in parallel ────────────────
    const [
      idText, poaText,
      selfieFaces, idFaces,
      selfieLabels, idLabels,
      faceMatchScore,
      duplicateFaceResult,
      velocityResult, docReuseResult,
    ] = await Promise.all([
      cfg.ocr_name_match  ? detectText(input.idB64)                                          : Promise.resolve(""),
      cfg.proof_of_address && input.poaB64 && !poaIsPdf ? detectText(input.poaB64)         : Promise.resolve(""),
      detectFaces(input.selfieB64),
      cfg.ocr_name_match  ? detectFaces(input.idB64)                                        : Promise.resolve([]),
      detectLabels(input.selfieB64),
      detectLabels(input.idB64),
      cfg.face_match      ? compareFaces(input.selfieB64, input.idB64)                      : Promise.resolve(-2),
      cfg.duplicate_face && input.clientId
        ? searchFaceCollection(input.selfieB64, input.clientId)
        : Promise.resolve({ duplicate: false } as FaceCollectionResult),
      Promise.resolve(cfg.velocity_check ? { tooMany: ctx.attempts_24h >= 3, count: ctx.attempts_24h } : { tooMany: false, count: 0 }),
      Promise.resolve(Boolean(cfg.document_reuse && input.documentNumber && ctx.document_reused)),
    ]);

    // ── Claude AI analysis (after OCR, uses results + ID image) ─
    const aiAnalysis = cfg.ai_analysis ? await claudeAnalyzeOcr(idText, poaText, {
      documentNumber: input.documentNumber,
      dateOfBirth:    input.dateOfBirth,
      country:        input.country,
      fullName:       input.fullName,
      city:           input.city,
    }, input.idB64, {
      nationality:             input.nationality,
      residenceStatus:         input.residenceStatus,
      sameNationalityResidence: input.sameNationalityResidence,
    }) : { suspicious: false, confidence: "low" as const, flags: [], summary: "AI analysis disabled" };

    const mrz       = cfg.mrz_validation ? parseMrz(idText) : { found: false, valid: false, expired: false, expiry: "", docNumber: "", nationality: "", surname: "", givenNames: "" };
    let riskScore   = 0;
    const flags: string[] = [];

    // ── Permit document check (if provided) ──────────────────────
    if (cfg.permit_check && input.permitB64) {
      const [permitText] = await Promise.all([detectText(input.permitB64 ?? "")]);
      if (!permitText || permitText.trim().length < 20) {
        flags.push("Permit document text unreadable"); riskScore += 15;
      } else {
        const permitNameMatch = nameMatchScore(permitText, input.fullName);
        if (permitNameMatch < 50) {
          flags.push(`Name on permit does not match account holder (${permitNameMatch}% match)`);
          riskScore += 20;
        }
        const pt = permitText.toLowerCase();
        if (pt.includes("expired") || pt.includes("cancelled")) {
          flags.push("Permit may be expired or cancelled"); riskScore += 30;
        }
      }
    }

    // ── 1. ID OCR ─────────────────────────────────────────────
    const idOcrFlags: string[] = [];
    let idOcrPenalty = 0;
    let idOcrPassed  = false;
    if (!idText || idText.trim().length < 20) {
      riskScore += 25; flags.push("ID document text unreadable");
    } else {
      const t = idText.toLowerCase();
      if (input.documentNumber && !t.includes(input.documentNumber.toLowerCase()))
        { idOcrPenalty += 15; idOcrFlags.push("Document number not found in ID"); }
      if (input.dateOfBirth && !dobFound(idText, input.dateOfBirth))
        { idOcrPenalty += 8;  idOcrFlags.push("Date of birth not found in ID"); }
      if (input.country) {
        const c = input.country.toLowerCase();
        if (!t.includes(c) && !(c === "mauritius" && t.includes("maurit")))
          { idOcrPenalty += 5; idOcrFlags.push("Country not found in ID text"); }
      }
      const nm = cfg.ocr_name_match ? nameMatchScore(idText, input.fullName) : 100;
      if (cfg.ocr_name_match && nm === 0) { idOcrPenalty += 30; idOcrFlags.push('Name on ID does not match your details at all'); }
      else if (cfg.ocr_name_match && nm < 50) { idOcrPenalty += 10; idOcrFlags.push(`Name mismatch: ${nm}% match with ID`); }
      if (mrz.found) idOcrPenalty = Math.max(0, idOcrPenalty - 5);
      idOcrPenalty = Math.min(idOcrPenalty, 30);
      idOcrPassed  = idOcrPenalty === 0;
      riskScore   += idOcrPenalty;
      flags.push(...idOcrFlags);
    }

    // ── 2. Expiry (MRZ) ───────────────────────────────────────
    if (mrz.found && mrz.expired) { riskScore += 40; flags.push(`ID document has expired (${mrz.expiry})`); }
    if (mrz.found && !mrz.valid)  { riskScore += 20; flags.push("MRZ checksum invalid — possible tamper"); }

    // ── 3. Face on ID doc ─────────────────────────────────────
    if (idFaces.length === 0) { riskScore += 10; flags.push("No face detected on ID document"); }

    // ── 4. Selfie face detection ──────────────────────────────
    let faceDetectResult = { count: selfieFaces.length, confidence: 0, passed: false };
    if (selfieFaces.length === 0) {
      riskScore += 35; flags.push("No face detected in selfie");
    } else if (selfieFaces.length > 1) {
      riskScore += 15; flags.push(`Multiple faces in selfie (${selfieFaces.length})`);
      faceDetectResult = { count: selfieFaces.length, confidence: selfieFaces[0].Confidence, passed: false };
    } else if (selfieFaces[0].Confidence < 80) {
      riskScore += 10; flags.push(`Low face confidence (${selfieFaces[0].Confidence.toFixed(0)}%)`);
      faceDetectResult = { count: 1, confidence: selfieFaces[0].Confidence, passed: false };
    } else {
      faceDetectResult = { count: 1, confidence: selfieFaces[0].Confidence, passed: true };
    }

    // ── 5. Face match: selfie vs ID ───────────────────────────
    let faceMatchResult = { similarity: faceMatchScore, passed: false };
    if      (faceMatchScore === -2) { /* face match disabled — skip */ }
    else if (faceMatchScore === -1) { riskScore += 15; flags.push("Could not detect face on ID for comparison"); }
    else if (faceMatchScore === 0)  { riskScore += 40; flags.push("Selfie does not match face on ID"); }
    else if (faceMatchScore < 80)   { riskScore += 20; flags.push(`Weak face match (${faceMatchScore.toFixed(0)}%)`); }
    else if (faceMatchScore < 90)   { riskScore += 8;  flags.push(`Moderate face match (${faceMatchScore.toFixed(0)}%)`); faceMatchResult = { similarity: faceMatchScore, passed: true }; }
    else                            { faceMatchResult = { similarity: faceMatchScore, passed: true }; }

    // ── 6. Liveness ───────────────────────────────────────────
    // Not done yet, and recorded as such. A result may only ever come from AWS to this server (liveness.ts),
    // never from the app.
    const livenessResult = { checked: false, passed: false, confidence: 0 };

    // ── 7. Spoof detection ────────────────────────────────────
    const { penalty: sp, flag: sf } = scoreSpoofFromLabels(selfieLabels);
    riskScore += sp;
    if (sf) flags.push(sf);

    // ── 8. POA OCR ────────────────────────────────────────────
    let poaOcrResult = { penalty: 0, flags: [] as string[], passed: false, skipped: false };
    if (!input.poaB64 || !cfg.proof_of_address) {
      // Not supplied (allowed by the field rules) or the check is off: nothing to cross-check.
      poaOcrResult = { penalty: 0, flags: [], passed: false, skipped: true };
    } else if (poaIsPdf) {
      poaOcrResult = { penalty: 0, flags: [], passed: true, skipped: true };
      flags.push("POA is PDF — cross-check skipped, manual review required");
      riskScore += 10;
    } else if (!poaText || poaText.trim().length < 20) {
      riskScore += 15; flags.push("Proof of address text unreadable");
    } else {
      const { penalty, flags: f } = scorePoaOcr(poaText, input.city, input.addressLine1);
      riskScore += penalty; flags.push(...f);
      poaOcrResult = { penalty, flags: f, passed: penalty === 0, skipped: false };
    }

    // ── 9. Doc classification ─────────────────────────────────
    const docClass = classifyIdDocument(idLabels, limits["kyc.id_confidence_min"]);
    if (!docClass.isIdDoc && idText.trim().length < 20) {
      riskScore += 15; flags.push("Uploaded ID does not appear to be an identity document");
    }

    // ── 10. Duplicate face (cross-user) ───────────────────────
    if (duplicateFaceResult.duplicate) {
      riskScore += 60; flags.push(`Face matches another account (${duplicateFaceResult.similarity?.toFixed(0)}% similarity)`);
    }

    // ── 11. Velocity ──────────────────────────────────────────
    if (velocityResult.tooMany) {
      riskScore += 20; flags.push(`High submission velocity: ${velocityResult.count} attempts in 24h`);
    }

    // ── 12. Document reuse ────────────────────────────────────
    if (docReuseResult) {
      riskScore += 50; flags.push("Document number already used by another account");
    }

    // ── 13. Claude AI flags ───────────────────────────────────
    if (aiAnalysis.suspicious) {
      const aiPenalty = aiAnalysis.confidence === "high" ? 25 : aiAnalysis.confidence === "medium" ? 15 : 8;
      riskScore += aiPenalty;
      flags.push(...aiAnalysis.flags.map(f => `[AI] ${f}`));
    }

    // ── Final decision ────────────────────────────────────────
    riskScore = Math.min(riskScore, 100);

    // AI address flag = soft flag only (too many false positives for hard reject)
    const aiAddrFlag = aiAnalysis.flags.some((f) => f.toLowerCase().includes('address') && f.toLowerCase().includes('mismatch'));
    if (aiAddrFlag) { riskScore += 15; } // pushes toward pending_review but never hard rejects

    // AI-detected name mismatch = instant rejection (wrong person's ID)
    const aiNameMismatch = cfg.ai_analysis && aiAnalysis.suspicious && aiAnalysis.confidence === 'high' &&
      aiAnalysis.flags.some((f) => f.toLowerCase().includes('name_mismatch') || f.toLowerCase().includes('name mismatch'));
    const hardReject =
      selfieFaces.length === 0      ||
      (cfg.face_match && faceMatchScore === 0) ||
      sp >= limits["kyc.spoof_reject_score"] ||
      docReuseResult                ||
      duplicateFaceResult.duplicate ||
      (mrz.found && mrz.expired === true) ||
      aiNameMismatch;

    const nm = nameMatchScore(idText, input.fullName);

    const details = {
      idOcr:          { textExtracted: idText.slice(0, 600), penalty: idOcrPenalty, flags: idOcrFlags, passed: idOcrPassed, nameMatchScore: nm },
      mrz:            { found: mrz.found, valid: mrz.valid, docNumber: mrz.docNumber, nationality: mrz.nationality, expiry: { checked: mrz.found, expired: mrz.expired ?? false, expiry: mrz.expiry ?? "" } },
      idFaceCheck:    { count: idFaces.length, passed: idFaces.length > 0 },
      faceDetection:  faceDetectResult,
      faceMatch:      faceMatchResult,
      liveness:       livenessResult,
      spoofCheck:     { penalty: sp, passed: sp === 0, labels: selfieLabels.slice(0, 8).map(l => `${l.Name} (${l.Confidence.toFixed(0)}%)`) },
      poaOcr:         { textExtracted: poaText.slice(0, 400), ...poaOcrResult },
      docClassification: docClass,
      fraudChecks:    { velocity: velocityResult, documentReuse: { flagged: docReuseResult }, duplicateFace: duplicateFaceResult },
      aiAnalysis,
    };

    // ── Checks that are on but didn't happen ──────────────────
    // Nobody is verified by a check that couldn't be done: a person looks instead.
    const notDone = [
      cfg.face_match && faceMatchScore === -1 && "face match",
      cfg.duplicate_face && duplicateFaceResult.ran === false && "same face on another account",
      cfg.ai_analysis && aiAnalysis.ran === false && "tampering check",
      cfg.proof_of_address && poaOcrResult.skipped && Boolean(input.poaB64) && "proof of address (a PDF)",
    ].filter((check): check is string => typeof check === "string");
    if (notDone.length) flags.push(`Look by hand, not checked: ${notDone.join(", ")}`);

    // ── Index face on clean/review pass (not hard reject) ─────
    // AI suspicious:true with medium/high confidence always forces review
    const aiForceReview = aiAnalysis.suspicious && (aiAnalysis.confidence === 'high' || aiAnalysis.confidence === 'medium');
    const needsReview = riskScore >= limits["kyc.review_risk_score"] || aiForceReview || notDone.length > 0;
    if (!hardReject && input.clientId && faceMatchScore >= 90) {
      // Only index high-confidence matches to keep collection clean
      indexFace(input.selfieB64, input.clientId).catch(() => {});
    }

    const outcome = hardReject || aiNameMismatch ? "rejected" : needsReview ? "pending_review" : "verified";
    if (records) {
      const submissionId = await recordOutcome(uid, input, outcome, { referenceId, riskScore, flags, details, faceMatchScore, nm, mrz });
      if (!submissionId) {
        return res.status(500).json({ ok: false, referenceId, reason: "We couldn't save your verification. Nothing was changed. Please try again." });
      }
      if (outcome !== "rejected") await fileKycInVault(uid, submissionId, input);
    }

    // The applicant gets the outcome and, where a new photo or document would help, what to change. Scores, flags
    // and the checks themselves stay in our record (kyc_submissions), for Ficium's reviewers.
    if (outcome === "rejected") {
      return res.status(200).json({ ok: false, referenceId, reason:
        aiNameMismatch ? "The name on your ID does not match the details you provided. Please ensure you are uploading your own ID document."
        : mrz.found && mrz.expired ? "This ID has expired. Use one that is still valid."
        : selfieFaces.length === 0 ? "We couldn't see your face in the selfie. Take it again in good light."
        : cfg.face_match && faceMatchScore === 0 ? "Your selfie doesn't match the photo on your ID. Take both again in good light, with only you in the selfie."
        : `We couldn't verify your identity automatically. Contact Ficium support and quote ${referenceId}.` });
    }
    return res.status(200).json({ ok: true, referenceId, needsReview, status: outcome });

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[kyc-verify] PIPELINE ERROR:", msg);
    return res.status(200).json({
      ok: false, referenceId,
      reason: "We couldn't complete the checks just now. Nothing was saved. Please try again.",
    });
  }
}
