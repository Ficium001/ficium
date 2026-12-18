// =============================================================
// Ficium KYC — Orchestrator
//
// Handles: upload → provider.verify() → DB write → audit log.
// Writes full KYC detail to kyc_submissions table.
// The server records the submission and kyc_status (see api/_kyc/verify.ts).
// =============================================================
import { supabase , getCachedUser } from "../../../shared/lib/supabase";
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

export async function getKycRequirements(): Promise<KycRequirements> {
  const { data, error } = await supabase.rpc("kyc_form_requirements");
  if (error || !data || typeof data !== "object") return STRICT_REQUIREMENTS;
  return { ...STRICT_REQUIREMENTS, ...(data as Partial<KycRequirements>) };
}

export type KycResult =
  | { ok: true;  needsReview: boolean }
  | { ok: false; error: string };

/* ---------- Upload helper ---------- */

async function uploadKycFile(
  userId: string,
  file:   File,
  label:  "id" | "selfie" | "proof_of_address"
): Promise<{ path: string } | { error: string }> {
  const big = tooBig(file, appSettingsNow()["kyc.upload_max_mb"]);
  if (big) return { error: big };
  const ext  = file.name.split(".").pop() ?? "jpg";
  const path = `${userId}/${label}-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from("kyc-documents")
    .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type }); // evidence is never overwritten

  if (error) return { error: error.message };
  return { path };
}

/* ---------- Public API ---------- */

export async function submitKyc(input: KycInput): Promise<KycResult> {
  const { data: authData } = await getCachedUser();
  const userId = authData.user?.id;
  if (!userId) return { ok: false, error: "Not signed in." };

  // Fetch client's full name for name matching
  const { data: clientData } = await supabase
    .from("clients")
    .select("full_name")
    .eq("id", userId)
    .single();
  const fullName = clientData?.full_name ?? undefined;

  // 1. Upload the documents in parallel (the signup ID photo is already stored)
  if (!input.idFile && !input.idPath) return { ok: false, error: "Please upload an image of your ID document." };
  const [idUpload, selfieUpload, proofUpload] = await Promise.all([
    input.idFile ? uploadKycFile(userId, input.idFile, "id") : Promise.resolve({ path: input.idPath! }),
    uploadKycFile(userId, input.selfieFile, "selfie"),
    input.proofOfAddressFile ? uploadKycFile(userId, input.proofOfAddressFile, "proof_of_address") : Promise.resolve(null),
  ]);

  if ("error" in idUpload)    return { ok: false, error: `ID upload failed: ${idUpload.error}` };
  if ("error" in selfieUpload)return { ok: false, error: `Selfie upload failed: ${selfieUpload.error}` };
  if (proofUpload && "error" in proofUpload) return { ok: false, error: `Proof upload failed: ${proofUpload.error}` };

  // Upload permit if provided
  let permitUpload: { path: string } | null = null;
  if (input.permitFile) {
    const r = await uploadKycFile(userId, input.permitFile, "permit" as "id");
    if ("error" in r) return { ok: false, error: `Permit upload failed: ${r.error}` };
    permitUpload = r;
  }

  // 2. Run provider verification
  const verification = await activeProvider.verify({
    userId,
    fullName,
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
  await audit.kycSubmitted(userId);
  return { ok: true, needsReview: verification.needsReview ?? false };
}
