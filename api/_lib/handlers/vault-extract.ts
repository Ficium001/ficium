/**
 * api/vault-extract.ts
 * POST /api/vault-extract
 *
 * Triggered by vault_extract.dispatch() via pg_net immediately after a
 * client_vault_document INSERT. Downloads the file from Supabase Storage,
 * sends it to Claude Vision for structured data extraction, writes results
 * back into the DB, and saves the figures in the borrower's profile.
 *
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  FLOW                                                           │
 * │  DB INSERT → pg_net trigger → this endpoint                     │
 * │    1. Download file from Storage                                │
 * │    2. Claude Vision → structured JSON (doc-type-aware prompt)   │
 * │    3. Score confidence                                          │
 * │    4. Append access log entry                                   │
 * │    5. Write extraction result back to client_vault_document     │
 * │    6. save_vault_figures(): profile and "attested" in one go    │
 * │       (marriage_certificate → couple_relationship_document RPC) │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * Auth: X-Service-Secret (shared secret, same as marketplace sync).
 * Documents NEVER leave Ficium — institutions only see attested data points.
 *
 * Env required: ANTHROPIC_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *               APP_SERVICE_SECRET
 */

import { Env }         from "../env.js";
import { getServiceDb, type ServiceDb } from "../db.js";
import { clientHome } from "../client-home.js";
import { traffic } from "../api-traffic.js";
import { MODELS } from "../models.js";

export const config = { runtime: "nodejs" };

// ── Types ──────────────────────────────────────────────────────────────────

type VaultDocType =
  | "nic" | "passport" | "birth_certificate" | "driving_licence"
  | "title_deed" | "valuation_report" | "land_registry_extract"
  | "payslip" | "employment_letter" | "tax_return"
  | "bank_statement" | "loan_statement" | "credit_card_statement"
  | "brn_certificate" | "audited_accounts" | "insurance_policy"
  | "marriage_certificate" | "other";

type ExtractStatus =
  | "pending" | "processing" | "extracted" | "attested" | "failed" | "manual_review";

interface VaultDocument {
  id:           string;
  client_id:    string;
  doc_type:     VaultDocType;
  storage_path: string;
  mime_type:    string | null;
}

// ── Extraction prompts (one per doc type — bank-grade specificity) ──────────

const PROMPTS: Partial<Record<VaultDocType, string>> = {
  payslip: `Extract from this payslip. Return ONLY valid JSON, no markdown.
{
  "employer_name":    string,
  "employee_name":    string,
  "gross_monthly":    number (MUR),
  "net_monthly":      number (MUR),
  "pay_period":       string (e.g. "June 2026"),
  "pay_date":         string (ISO date YYYY-MM-DD),
  "employment_type":  "permanent" | "contract" | "part_time"
}
Omit keys you cannot read.`,

  employment_letter: `Extract from this employment letter. Return ONLY valid JSON, no markdown.
{
  "employer_name":    string,
  "employee_name":    string,
  "position":         string,
  "gross_monthly":    number (MUR),
  "employment_type":  "permanent" | "contract",
  "start_date":       string (ISO date),
  "letter_date":      string (ISO date)
}
Omit keys you cannot read.`,

  bank_statement: `Extract from this bank statement. Return ONLY valid JSON, no markdown.
{
  "bank_name":              string,
  "account_holder":         string,
  "statement_period_from":  string (ISO date),
  "statement_period_to":    string (ISO date),
  "opening_balance":        number,
  "closing_balance":        number,
  "total_credits":          number,
  "total_debits":           number,
  "average_monthly_credit": number,
  "currency":               string (default "MUR")
}
Omit keys you cannot read.`,

  loan_statement: `Extract from this loan statement. Return ONLY valid JSON, no markdown.
{
  "lender_name":         string,
  "borrower_name":       string,
  "loan_type":           "personal_loan" | "mortgage" | "vehicle_loan" | "credit_card" | "overdraft" | "other",
  "outstanding_balance": number (MUR),
  "monthly_repayment":   number (MUR),
  "remaining_months":    number,
  "interest_rate":       number (percentage),
  "statement_date":      string (ISO date)
}
Omit keys you cannot read.`,

  credit_card_statement: `Extract from this credit card statement. Return ONLY valid JSON, no markdown.
{
  "lender_name":        string,
  "cardholder_name":    string,
  "outstanding_balance": number (MUR),
  "minimum_payment":    number (MUR),
  "credit_limit":       number (MUR),
  "statement_date":     string (ISO date)
}
Omit keys you cannot read.`,

  title_deed: `Extract from this Mauritius title deed / acte de vente. Return ONLY valid JSON, no markdown.
Note: convert toises→sqm (×3.8) and arpents→sqm (×4047) if needed.
{
  "registered_owner": string,
  "property_address": string,
  "land_area_sqm":    number,
  "property_type":    "land" | "apartment" | "villa" | "commercial" | "other",
  "deed_date":        string (ISO date),
  "deed_ref":         string (Registrar General reference),
  "is_mortgaged":     boolean,
  "mortgage_lender":  string (if mortgaged)
}
Omit keys you cannot read.`,

  valuation_report: `Extract from this property valuation report. Return ONLY valid JSON, no markdown.
{
  "property_address": string,
  "market_value":     number (MUR),
  "valuation_date":   string (ISO date),
  "valuer_name":      string,
  "property_type":    string,
  "land_area_sqm":    number
}
Omit keys you cannot read.`,

  tax_return: `Extract from this tax return. Return ONLY valid JSON, no markdown.
{
  "taxpayer_name":       string,
  "tax_year":            string (e.g. "2024/2025"),
  "gross_income":        number (MUR),
  "net_taxable_income":  number (MUR),
  "tax_paid":            number (MUR)
}
Omit keys you cannot read.`,

  insurance_policy: `Extract from this insurance policy. Return ONLY valid JSON, no markdown.
{
  "insurer_name":     string,
  "policy_holder":    string,
  "policy_type":      "life" | "property" | "vehicle" | "health" | "other",
  "sum_insured":      number (MUR),
  "premium_monthly":  number (MUR),
  "policy_start":     string (ISO date),
  "policy_expiry":    string (ISO date),
  "property_address": string (if property policy)
}
Omit keys you cannot read.`,

  marriage_certificate: `Extract from this marriage certificate. Return ONLY valid JSON, no markdown.
{
  "party_1_full_name": string (as printed on the certificate),
  "party_2_full_name": string (as printed on the certificate),
  "marriage_date":     string (ISO date),
  "registration_number": string,
  "registrar_office":  string,
  "issuing_country":   string
}
Omit keys you cannot read. If this document is not a marriage certificate, return {"error":"not_a_marriage_certificate"}.`,
};

const DEFAULT_PROMPT =
  `Extract all structured financial data from this document. ` +
  `Return ONLY valid JSON with snake_case keys. ` +
  `If you cannot extract meaningful data return {"error":"unable_to_extract"}.`;

// Expected field count per type — used for confidence scoring
const EXPECTED_FIELDS: Partial<Record<VaultDocType, number>> = {
  payslip: 7, employment_letter: 7, bank_statement: 9,
  loan_statement: 8, credit_card_statement: 6,
  title_deed: 8, valuation_report: 6, tax_return: 5, insurance_policy: 8,
  marriage_certificate: 4,
};

// ── Claude Vision call ──────────────────────────────────────────────────────

async function extractWithClaude(
  base64: string,
  mimeType: string,
  docType: VaultDocType,
  currency: string,
): Promise<{ raw: Record<string, unknown>; confidence: number }> {
  const prompt    = (PROMPTS[docType] ?? DEFAULT_PROMPT).replace(/\bMUR\b/g, currency); // amounts are kept in the client's home currency
  const isPdf     = mimeType === "application/pdf";
  const mediaType = isPdf ? "application/pdf" : mimeType;

  const res = await traffic.fetch("ai.documents_out")("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type":      "application/json",
      "x-api-key":         Env.anthropicApiKey(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model:      MODELS.documents,
      max_tokens: 1024,
      messages: [{
        role:    "user",
        content: [
          isPdf
            ? { type: "document", source: { type: "base64", media_type: mediaType, data: base64 } }
            : { type: "image",    source: { type: "base64", media_type: mediaType, data: base64 } },
          { type: "text", text: prompt },
        ],
      }],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Claude API ${res.status}: ${body}`);
  }

  const json    = await res.json() as { content: Array<{ type: string; text?: string }> };
  const rawText = json.content.find((b) => b.type === "text")?.text ?? "{}";

  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(rawText.replace(/```json|```/g, "").trim());
  } catch {
    data = { error: "parse_failed", raw: rawText.slice(0, 500) };
  }

  const fieldCount    = Object.keys(data).filter((k) => k !== "error").length;
  const expectedCount = EXPECTED_FIELDS[docType] ?? 4;
  const confidence    = "error" in data ? 0 : Math.min(fieldCount / expectedCount, 1.0);

  return { raw: data, confidence };
}

// ── What goes to the borrower's profile ────────────────────────────────────

/** An amount as read: "45,000.00" or 45000. Anything else, nothing. */
function amount(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.replace(/[,\s]/g, "")) : typeof v === "number" ? v : NaN;
  return n > 0 && n <= 1e11 ? Math.round(n * 100) / 100 : null;
}
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null);
/** A day that exists, as YYYY-MM-DD: one that doesn't would make the database refuse everything read with it. */
function day(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : null;
}
/** The profile's own names for loans (api/_v1/dossier.ts). */
const LOAN_TYPE: Record<string, string> = { personal_loan: "personal", mortgage: "mortgage", vehicle_loan: "vehicle", credit_card: "credit_card" };

/** What save_vault_figures() takes (migration vault_figures). Nothing not read: null keys are left out. */
export function figures(docType: VaultDocType, data: Record<string, unknown>): Record<string, unknown> {
  const all = (): Record<string, unknown> => {
    switch (docType) {
      case "payslip":
      case "employment_letter":
        return { income: amount(data.gross_monthly) };
      case "tax_return": { // a year's income
        const year = amount(data.gross_income);
        return { income: year && Math.round((year / 12) * 100) / 100 };
      }
      case "loan_statement":
      case "credit_card_statement": {
        const months = amount(data.remaining_months);
        return {
          outstanding: amount(data.outstanding_balance),
          monthly:     amount(data.monthly_repayment ?? data.minimum_payment),
          loan_type:   docType === "credit_card_statement" ? "credit_card" : LOAN_TYPE[String(data.loan_type)] ?? "other",
          lender:      text(data.lender_name),
          months:      months && months <= 1200 ? Math.round(months) : null,
        };
      }
      case "title_deed":
      case "valuation_report":
        return {
          address: text(data.property_address), land_area_sqm: amount(data.land_area_sqm), property_type: text(data.property_type),
          market_value: amount(data.market_value), valuation_date: day(data.valuation_date), valuer: text(data.valuer_name),
          owner: text(data.registered_owner), deed_date: day(data.deed_date), deed_ref: text(data.deed_ref),
          is_mortgaged: data.is_mortgaged === true || null, mortgage_lender: text(data.mortgage_lender),
        };
      default: // kept for the record: nothing goes to the profile
        return {};
    }
  };
  return Object.fromEntries(Object.entries(all()).filter(([, v]) => v != null));
}

/**
 * Marriage certificate → couple verification.
 *
 * Couple-only scope for now: at extraction time, the uploader has at most
 * one pending couple_link (created automatically on invitation acceptance —
 * see accept_request_invitation). We locate that link and hand the
 * structured extracted names to submit_couple_relationship_document, which
 * does the actual name cross-match against both clients' verified
 * full_name and flips couple_link.status -> 'verified' on a match.
 */
async function attestCoupleRelationship(
  db: ServiceDb,
  clientId: string,
  documentId: string,
  data: Record<string, unknown>,
): Promise<void> {
  const { data: pendingCouple, error: coupleError } = await (db as any)
    .from("couple_link")
    .select("id")
    .or(`client_a_id.eq.${clientId},client_b_id.eq.${clientId}`)
    .eq("status", "pending_verification")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (coupleError) throw new Error(`couple_link: ${coupleError.message}`);
  if (!pendingCouple?.id) {
    console.warn(`[vault-extract] marriage_certificate uploaded by ${clientId} but no pending couple_link found`);
    return;
  }

  // Structured names, not a raw OCR blob — submit_couple_relationship_document
  // does a containment + trigram match against this text.
  const nameText = [data.party_1_full_name, data.party_2_full_name]
    .filter(Boolean)
    .join(" \n ");

  const { error } = await (db as any).rpc("submit_couple_relationship_document", {
    p_couple_link_id: pendingCouple.id,
    p_vault_document_id: documentId,
    p_uploader_client_id: clientId,
    p_extracted_text: nameText || "",
  });

  if (error) throw new Error(`submit_couple_relationship_document: ${error.message}`);
}

// ── Helper: pluck doc_date / doc_ref / expires_at from extracted data ───────

function pluckMeta(data: Record<string, unknown>): {
  doc_date: string | null;
  doc_ref:  string | null;
  expires_at: string | null;
} {
  return {
    doc_date:   day(data.pay_date ?? data.deed_date ?? data.valuation_date
                  ?? data.statement_date ?? data.letter_date ?? data.marriage_date),
    doc_ref:    text(data.deed_ref ?? data.policy_number ?? data.registration_number),
    expires_at: day(data.policy_expiry ?? data.expiry_date),
  };
}

// ── Handler ─────────────────────────────────────────────────────────────────

// ── Named export for internal router ──────────────────────────────────────
export async function handle(body: unknown, res: any): Promise<void> {
  const { document_id } = (body ?? {}) as { document_id?: string };
  if (!document_id) return res.status(400).json({ error: "document_id required" });

  const db = getServiceDb();

  const { data: docRaw, error: docErr } = await (db as any)
    .from("client_vault_document")
    .select("id, client_id, doc_type, storage_path, mime_type")
    .eq("id", document_id)
    .single() as { data: VaultDocument | null; error: unknown };

  if (docErr || !docRaw) {
    return res.status(404).json({ error: "Document not found" });
  }

  const doc = docRaw;
  const now = new Date().toISOString();

  // This country's documents may not go to an AI abroad: a person reads them. Not even downloaded.
  if (!Env.aiAllowed()) {
    await (db as any).from("client_vault_document")
      .update({ extract_status: "manual_review" as ExtractStatus, updated_at: now }).eq("id", document_id);
    return res.status(200).json({ ok: true, status: "manual_review", confidence: 0 });
  }

  try {
    const { data: fileData, error: dlErr } = await (db as any).storage
      .from("documents")
      .download(doc.storage_path) as { data: Blob | null; error: { message: string } | null };

    if (dlErr || !fileData) throw new Error(`Storage download: ${dlErr?.message ?? "no data"}`);

    const buffer   = Buffer.from(await fileData.arrayBuffer());
    const base64   = buffer.toString("base64");
    const mimeType = doc.mime_type ?? "image/jpeg";

    const { raw, confidence } = await extractWithClaude(base64, mimeType, doc.doc_type, (await clientHome(doc.client_id)).currency);

    const hasError      = "error" in raw;
    const lowConfidence = confidence < 0.4;
    const status: ExtractStatus = hasError
      ? "failed"
      : lowConfidence ? "manual_review" : "extracted";

    const meta = pluckMeta(raw);

    // Read: that goes in the access log whatever comes of it. A gap there is reported, as in api/_v1/vault.ts.
    const { error: logError } = await (db as any).from("client_vault_access_log").insert({
      document_id,
      client_id: doc.client_id,
      action:    "extract",
      actor_id:  null,
    });
    if (logError) console.error(JSON.stringify({ level: "error", msg: "vault_access_not_logged", action: "extract", documentId: document_id, code: logError.code }));

    const { error: readError } = await (db as any).from("client_vault_document").update({
      extract_status: status,
      extract_raw:    raw,
      confidence,
      extracted_at:   now,
      doc_date:       meta.doc_date,
      doc_ref:        meta.doc_ref,
      expires_at:     meta.expires_at,
      extract_error:  hasError ? String(raw.error) : null,
      updated_at:     now,
    }).eq("id", document_id);
    if (readError) throw new Error(`client_vault_document: ${readError.message}`);

    if (!hasError && !lowConfidence) {
      if (doc.doc_type === "marriage_certificate") await attestCoupleRelationship(db, doc.client_id, document_id, raw);
      // The figures and the "attested" status in one go: all of it, or nothing.
      const { error: saveError } = await (db as any).rpc("save_vault_figures", { p_document: document_id, p_read: figures(doc.doc_type, raw) });
      if (saveError) throw new Error(`save_vault_figures: ${saveError.message}`);
    }

    return res.status(200).json({
      ok:         true,
      status:     hasError || lowConfidence ? status : "attested",
      confidence,
    });

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[vault-extract]", message);

    const { error: failError } = await (db as any).from("client_vault_document").update({
      extract_status: "failed" as ExtractStatus,
      extract_error:  message,
      updated_at:     now,
    }).eq("id", document_id);
    if (failError) console.error("[vault-extract] status not saved:", failError.message);

    return res.status(500).json({ ok: false, error: message });
  }
}
