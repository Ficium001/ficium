/**
 * api/kyc-setup.ts
 * POST /api/kyc-setup
 *
 * One-time setup endpoint — creates the Rekognition face collection.
 * Call once after deployment. Protected by a setup secret.
 */

import { Env } from "../_lib/env.js";
import { awsPost as awsPostService } from "./aws.js";
const getEnv = (k: string) => (globalThis as any).process?.env?.[k] ?? "";

/** Rekognition call, signed once in ./aws.ts. */
const awsPost = (target: string, body: object) => awsPostService("rekognition", target, body);

export async function setupHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  // Fail closed: with KYC_SETUP_SECRET unset this endpoint used to accept anyone.
  const secret = getEnv("KYC_SETUP_SECRET");
  if (!secret || req.headers["x-setup-secret"] !== secret)
    return res.status(401).json({ error: "Unauthorized" });

  try {
    await awsPost("RekognitionService.CreateCollection", { CollectionId: Env.kycFaceCollectionId() });
    return res.status(200).json({ ok: true, message: `Collection '${Env.kycFaceCollectionId()}' created in ${Env.kycAwsRegion()}` });
  } catch (err) {
    if (String(err).includes("ResourceAlreadyExistsException"))
      return res.status(200).json({ ok: true, message: "Collection already exists" });
    return res.status(500).json({ error: String(err) });
  }
}
