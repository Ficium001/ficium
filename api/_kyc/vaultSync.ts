/**
 * api/_kyc/vaultSync.ts
 * ─────────────────────────────────────────────────────────────
 * ?action=vault-sync (POST, signed in): makes sure the borrower's current KYC
 * documents are in their vault as read-only copies.
 *
 * New submissions are filed by verify.ts. This covers borrowers who passed KYC
 * before vault filing existed (and any filing that failed): the vault calls it
 * once per session, and it does nothing when the copies are already there.
 * Idempotent end to end (unique copy per submission and type).
 */

import { supabaseQuery } from "./db.js";
import { fileKycInVault } from "./verify.js";

type Sub = {
  id: string; status: string; document_type: string | null;
  id_document_path: string | null; proof_of_address_path: string | null; permit_path: string | null;
};

export async function syncKycToVault(uid: string): Promise<number> {
  const id = encodeURIComponent(uid);
  const [latest] = (await supabaseQuery(
    `kyc_submissions?client_id=eq.${id}&select=id,status,document_type,id_document_path,proof_of_address_path,permit_path` +
    `&order=submitted_at.desc&limit=1`,
  )) as Sub[];
  // Only the latest submission counts, and only if it was not rejected.
  if (!latest || (latest.status !== "verified" && latest.status !== "pending_review")) return 0;

  const filed = await supabaseQuery(
    `client_vault_document?kyc_submission_id=eq.${encodeURIComponent(latest.id)}&select=id&limit=1`,
  );
  if (filed.length > 0) return 0;

  return fileKycInVault(uid, latest.id, {
    documentType: latest.document_type, idPath: latest.id_document_path,
    poaPath: latest.proof_of_address_path, permitPath: latest.permit_path,
  });
}

export async function vaultSyncHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const uid = String(req.authUserId ?? "");
  if (!uid) return res.status(401).json({ error: "Sign in required" });
  try {
    return res.status(200).json({ filed: await syncKycToVault(uid) });
  } catch (e) {
    console.error("[kyc-vault-sync]", e instanceof Error ? e.message : e);
    return res.status(200).json({ filed: 0 });
  }
}
