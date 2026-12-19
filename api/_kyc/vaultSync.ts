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

import { supabaseRpc } from "./db.js";
import { fileKycInVault } from "./verify.js";

type Pending = {
  submission_id: string; document_type: string | null;
  id_document_path: string | null; proof_of_address_path: string | null; permit_path: string | null;
};

export async function syncKycToVault(uid: string): Promise<number> {
  // Latest submission, not rejected, nothing filed yet: decided in the DB
  // (service_role has no direct read on kyc_submissions, by design).
  const r = await supabaseRpc<Pending[]>("kyc_vault_pending", { p_client: uid });
  if (!r.ok) { console.error("[kyc-vault-sync] lookup failed"); return 0; }
  const p = Array.isArray(r.data) ? r.data[0] : undefined;
  if (!p) return 0;
  return fileKycInVault(uid, p.submission_id, {
    documentType: p.document_type, idPath: p.id_document_path,
    poaPath: p.proof_of_address_path, permitPath: p.permit_path,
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
