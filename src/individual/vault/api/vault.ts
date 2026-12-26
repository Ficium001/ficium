/**
 * src/individual/vault/api/vault.ts
 *
 * Client-side vault API — upload, list, delete, get a link to view.
 * Extraction is handled server-side automatically after upload, and the server
 * writes every upload and view in the vault's access log.
 */

import { api, sendFile } from "@/shared/lib/api";
import { apiFetch } from "@/shared/lib/apiClient";
import { appSettingsNow, tooBig } from "@/shared/settings/appSettings";

export type VaultDocType =
  | "nic" | "passport" | "birth_certificate" | "driving_licence"
  | "title_deed" | "valuation_report" | "land_registry_extract"
  | "payslip" | "employment_letter" | "tax_return"
  | "bank_statement" | "loan_statement" | "credit_card_statement"
  | "brn_certificate" | "audited_accounts"
  | "insurance_policy" | "other"
  // Filed by identity verification only (read-only copies):
  | "proof_of_address" | "residence_permit" | "marriage_certificate";

export type ExtractStatus =
  | "pending" | "processing" | "extracted" | "attested" | "failed" | "manual_review";

export type VaultDocument = {
  id:              string;
  doc_type:        VaultDocType;
  file_name:       string;
  file_size_bytes: number | null;
  extract_status:  ExtractStatus;
  confidence:      number | null;
  doc_date:        string | null;
  expires_at:      string | null;
  created_at:      string;
  attested_at:     string | null;
  /** "kyc": a read-only copy filed by identity verification. */
  source:          "upload" | "kyc";
  /** The borrower can't change it now: filed by the ID check, or sent to a bank. */
  locked:          boolean;
  /** Sent to a bank, and opened by Ficium for a correction until then. */
  unlocked_until:  string | null;
};

export type VaultProperty = {
  id:             string;
  address:        string | null;
  property_type:  string | null;
  land_area_sqm:  number | null;
  market_value:   number | null;
  valuation_date: string | null;
  is_mortgaged:   boolean;
  verified:       boolean;
};

export type UploadResult =
  | { ok: true;  document: VaultDocument }
  | { ok: false; error: string };

export async function uploadVaultDocument(
  file: File,
  docType: VaultDocType,
): Promise<UploadResult> {
  const big = tooBig(file, appSettingsNow()["app.vault_upload_max_mb"]);
  if (big) return { ok: false, error: big };

  const { data: added, error } = await api.post<{ document: VaultDocument; uploadUrl: string }>("/vault/documents", {
    docType, fileName: file.name, type: file.type, size: file.size,
  });
  if (error) return { ok: false, error: error.message };

  if (!(await sendFile(added.uploadUrl, file))) {
    const { error: left } = await api.delete(`/vault/documents/${added.document.id}?neverUploaded=true`);
    // The file never reached storage, but its record is still here: an orphan.
    if (left) console.error("[vault] orphan document record after failed upload", { documentId: added.document.id, code: left.code });
    return { ok: false, error: "The file didn't arrive. Check your connection and try again." };
  }

  await api.post(`/vault/documents/${added.document.id}/uploaded`);
  return { ok: true, document: added.document };
}

export async function listVaultDocuments(): Promise<VaultDocument[]> {
  return (await api.get<VaultDocument[]>("/vault/documents")).data ?? [];
}

export async function listVaultProperties(): Promise<VaultProperty[]> {
  return (await api.get<VaultProperty[]>("/vault/properties")).data ?? [];
}

/** A link to view the file, good for 15 minutes. */
export async function getVaultDocumentUrl(documentId: string): Promise<string | null> {
  return (await api.get<{ url: string }>(`/vault/documents/${documentId}/link`)).data?.url ?? null;
}

export async function deleteVaultDocument(documentId: string): Promise<boolean> {
  return !(await api.delete(`/vault/documents/${documentId}`)).error;
}

export async function getExtractionStatus(documentId: string): Promise<ExtractStatus | null> {
  return (await api.get<VaultDocument | null>(`/vault/documents/${documentId}`)).data?.extract_status ?? null;
}

export const DOC_TYPE_LABELS: Record<VaultDocType, string> = {
  nic:                   "National Identity Card",
  passport:              "Passport",
  birth_certificate:     "Birth Certificate",
  driving_licence:       "Driving Licence",
  title_deed:            "Title Deed",
  valuation_report:      "Property Valuation Report",
  land_registry_extract: "Land Registry Extract",
  payslip:               "Payslip",
  employment_letter:     "Employment Letter",
  tax_return:            "Tax Return",
  bank_statement:        "Bank Statement",
  loan_statement:        "Loan Statement",
  credit_card_statement: "Credit Card Statement",
  brn_certificate:       "BRN Certificate",
  audited_accounts:      "Audited Accounts",
  insurance_policy:      "Insurance Policy",
  other:                 "Other Document",
  proof_of_address:      "Proof of Address",
  residence_permit:      "Residence / Work Permit",
  marriage_certificate:  "Marriage Certificate",
};

export const EXTRACT_STATUS_LABELS: Record<ExtractStatus, string> = {
  pending:       "Queued",
  processing:    "Extracting data…",
  extracted:     "Data extracted",
  attested:      "Verified ✓",
  failed:        "Extraction failed",
  manual_review: "Needs review",
};

/**
 * Make sure the latest KYC documents are in the vault (borrowers verified
 * before vault filing existed). Server-side and idempotent; asked once per
 * app session. Returns how many documents were newly filed.
 */
let kycSyncAsked = false;
export async function syncKycDocumentsToVault(): Promise<number> {
  if (kycSyncAsked) return 0;
  kycSyncAsked = true;
  try {
    const res = await apiFetch("/api/kyc?action=vault-sync", { method: "POST" });
    if (!res.ok) return 0;
    const body = (await res.json()) as { filed?: number };
    return typeof body.filed === "number" ? body.filed : 0;
  } catch {
    return 0;
  }
}
