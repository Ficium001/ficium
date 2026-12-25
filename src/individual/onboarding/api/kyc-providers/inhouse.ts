// =============================================================
// Ficium KYC — In-House Provider (AWS Rekognition + Textract)
//
// Pipeline (server-side via /api/kyc):
//   1. Ask our API for a link to each uploaded file
//   2. Convert images to base64 in browser
//   3. POST to /api/kyc?action=verify
//   4. Server runs Textract OCR + Rekognition face/liveness
//   5. Returns scored result → DB write handled by orchestrator
//
// AWS keys never touch the browser.
// =============================================================

import { apiFetch } from "@/shared/lib/apiClient";
import { api } from "../../../../shared/lib/api";
import { compressBlobToBase64 } from "../../../../shared/lib/imageCompress";
import type { KycProvider, KycVerifyInput, KycVerifyResult } from "./types";

/* ---------- Helpers ---------- */

/**
 * Fetch image from URL, compress it to fit within Vercel's 4.5MB body limit,
 * and return as base64. PDFs are passed through uncompressed.
 */
async function fetchAsBase64(signedUrl: string, isPdf = false): Promise<string> {
  const res = await fetch(signedUrl);
  const blob = await res.blob();

  // PDFs: pass through directly (Rekognition doesn't process them anyway)
  if (isPdf || blob.type === "application/pdf") {
    const buffer = await blob.arrayBuffer();
    const bytes  = new Uint8Array(buffer);
    let binary   = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  }

  // Images: compress via shared helper to stay under ~1MB base64
  return compressBlobToBase64(blob);
}

/* ---------- Main provider ---------- */

export const inhouseProvider: KycProvider = {
  name: "inhouse_aws",

  async verify(input: KycVerifyInput): Promise<KycVerifyResult> {
    const referenceId = `aws-${Date.now()}`;

    try {
      // 1. A link to each file, in the order asked
      const paths = [input.idDocumentPath, input.selfiePath, input.proofOfAddressPath, input.permitPath].filter((p) => p !== undefined);
      const { data } = await api.post<{ links: string[] }>("/identity/files/links", { paths });
      if (!data) return { ok: false, reason: "Could not access uploaded documents. Please try again.", referenceId };
      const linkTo = (path: string | undefined) => (path ? data.links[paths.indexOf(path)] : null);
      const poaUrl = linkTo(input.proofOfAddressPath);
      const permitUrl = linkTo(input.permitPath);

      // 2. Fetch images as base64 (with compression for images, passthrough for PDF)
      const poaFileName = input.proofOfAddressPath?.split("/").pop() ?? "";
      const poaIsPdf    = poaFileName.toLowerCase().endsWith(".pdf");
      const permitIsPdf = (input.permitPath ?? "").toLowerCase().endsWith(".pdf");
      const [idB64, selfieB64, poaB64, permitB64] = await Promise.all([
        fetchAsBase64(linkTo(input.idDocumentPath)!),
        fetchAsBase64(linkTo(input.selfiePath)!),
        poaUrl ? fetchAsBase64(poaUrl, poaIsPdf) : Promise.resolve(null),
        permitUrl ? fetchAsBase64(permitUrl, permitIsPdf) : Promise.resolve(null),
      ]);

      // 3. Call server-side verify endpoint
      const res = await apiFetch("/api/kyc?action=verify", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(Object.entries({
          idB64,
          selfieB64,
          poaB64:         poaB64 ?? null,
          // The server records the outcome for the signed-in user from these:
          idPath:         input.idDocumentPath,
          selfiePath:     input.selfiePath,
          poaPath:        input.proofOfAddressPath,
          permitPath:     input.permitPath,
          documentType:   input.documentType,
          documentNumber: input.documentNumber,
          dateOfBirth:    input.dateOfBirth,
          country:        input.country,
          city:           input.city,
          addressLine1:   input.addressLine1,
          addressLine2:   input.addressLine2,
          postalCode:     input.postalCode,
          poaFileName:    poaFileName || null,
          nationality:             input.nationality,
          residenceStatus:         input.residenceStatus,
          sameNationalityResidence: input.sameNationalityResidence,
          permitB64:               permitB64 ?? null,
        }).filter(([_k, v]) => v !== null && v !== undefined))),
      });

      if (!res.ok) {
        const errText = await res.text();
        if (res.status === 400) {
          // A field the policy requires is missing: the server says which.
          try {
            const body = JSON.parse(errText) as { reason?: string };
            if (body.reason) return { ok: false, referenceId, reason: body.reason };
          } catch { /* not JSON: fall through */ }
        }
        throw new Error(`kyc-verify ${res.status}: ${errText.slice(0, 300)}`);
      }
      const result = await res.json() as KycVerifyResult & { flags?: string[] };
      return result;

    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[KYC inhouse] error:", msg);
      if (msg.includes("413") || msg.toLowerCase().includes("too large") || msg.toLowerCase().includes("payload")) {
        return { ok: false, referenceId, reason: "Your photo files are too large. Please use smaller images and try again." };
      }
      return { ok: false, referenceId, reason: `Verification failed: ${msg}. Please try again or contact support.` };
    }
  },
};
