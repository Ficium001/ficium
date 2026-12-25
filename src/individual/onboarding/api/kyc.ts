// =============================================================
// Ficium KYC — Orchestrator
//
// Handles: upload → provider.verify() → activity log.
// The server records the submission and kyc_status (see api/_kyc/verify.ts).
// =============================================================
import { api, sendFile } from "../../../shared/lib/api";
import { audit }    from "../../../shared/lib/audit";
import { activeProvider } from "./kyc-providers";
import { appSettingsNow, tooBig } from "@/shared/settings/appSettings";

/* ---------- Types ---------- */

export type KycInput = {
  documentType:      "national_id" | "passport" | "drivers_license" | "other";
  documentNumber:    string;
  dateOfBirth:       string;
  /** A new ID photo, or… */
  idFile?:           File;
  /** …the one scanned at signup, already in kyc-documents/<uid>/. */
  idPath?:           string;
  selfieFile:        File;
  /** Optional when the admin policy says so (the server enforces the policy). */
  proofOfAddressFile?: File;
  addressLine1?:     string;
  addressLine2?:     string;
  city?:             string;
  postalCode?:       string;
  country:           string;
  nationality?:      string;
  residenceStatus?:  "citizen" | "permanent_resident" | "work_permit" | "student_permit" | "other";
  sameNationalityResidence?: boolean;
  permitFile?:       File;
};

/** Which KYC fields are mandatory (admin policy). Server-enforced; the form mirrors it. */
export type KycRequirements = {
  proof_of_address: boolean;
  address_line1:    boolean;
  city:             boolean;
  postal_code:      boolean;
  permit:           boolean;
};

/** Used until the policy loads, or if it can't be read: ask for everything. */
export const STRICT_REQUIREMENTS: KycRequirements = {
  proof_of_address: true, address_line1: true, city: true, postal_code: false, permit: true,
};

/** What the identity form asks for, and the date of birth when signup already captured it. */
export async function getIdentityForm(): Promise<{ requirements: KycRequirements; dateOfBirth: string | null }> {
  const { data } = await api.get<{ requirements: Partial<KycRequirements> | null; dateOfBirth: string | null }>("/identity");
  return { requirements: { ...STRICT_REQUIREMENTS, ...data?.requirements }, dateOfBirth: data?.dateOfBirth ?? null };
}

export type KycResult =
  | { ok: true;  needsReview: boolean }
  | { ok: false; error: string };

/* ---------- Upload helper ---------- */

async function uploadKycFile(
  file: File,
  kind: "id" | "selfie" | "proof_of_address" | "permit",
): Promise<{ path: string } | { error: string }> {
  const big = tooBig(file, appSettingsNow()["kyc.upload_max_mb"]);
  if (big) return { error: big };
  const { data: place, error } = await api.post<{ path: string; uploadUrl: string }>("/identity/files", { kind, type: file.type });
  if (error) return { error: error.message };
  if (!(await sendFile(place.uploadUrl, file))) return { error: "The file didn't arrive. Check your connection and try again." };
  return { path: place.path };
}

/* ---------- Public API ---------- */

export async function submitKyc(input: KycInput): Promise<KycResult> {
  // 1. Upload the documents in parallel (the signup ID photo is already stored)
  if (!input.idFile && !input.idPath) return { ok: false, error: "Please upload an image of your ID document." };
  const [idUpload, selfieUpload, proofUpload] = await Promise.all([
    input.idFile ? uploadKycFile(input.idFile, "id") : Promise.resolve({ path: input.idPath! }),
    uploadKycFile(input.selfieFile, "selfie"),
    input.proofOfAddressFile ? uploadKycFile(input.proofOfAddressFile, "proof_of_address") : Promise.resolve(null),
  ]);

  if ("error" in idUpload)    return { ok: false, error: `ID upload failed: ${idUpload.error}` };
  if ("error" in selfieUpload)return { ok: false, error: `Selfie upload failed: ${selfieUpload.error}` };
  if (proofUpload && "error" in proofUpload) return { ok: false, error: `Proof upload failed: ${proofUpload.error}` };

  // Upload permit if provided
  let permitUpload: { path: string } | null = null;
  if (input.permitFile) {
    const r = await uploadKycFile(input.permitFile, "permit");
    if ("error" in r) return { ok: false, error: `Permit upload failed: ${r.error}` };
    permitUpload = r;
  }

  // 2. Run provider verification
  const verification = await activeProvider.verify({
    documentType:      input.documentType,
    documentNumber:    input.documentNumber,
    dateOfBirth:       input.dateOfBirth,
    addressLine1:      input.addressLine1,
    addressLine2:      input.addressLine2,
    city:              input.city,
    postalCode:        input.postalCode,
    country:           input.country,
    idDocumentPath:    idUpload.path,
    selfiePath:        selfieUpload.path,
    proofOfAddressPath:   proofUpload?.path,
    nationality:          input.nationality,
    residenceStatus:      input.residenceStatus,
    sameNationalityResidence: input.sameNationalityResidence,
    permitPath:           permitUpload?.path,
  });

  if (!verification.ok) {
    return { ok: false, error: verification.reason ?? "We could not verify your ID. Please try again." };
  }

  // The server has already recorded the submission and set the KYC status
  // (borrowers can't write either). Nothing to save from the browser.
  await audit.kycSubmitted();
  return { ok: true, needsReview: verification.needsReview ?? false };
}
