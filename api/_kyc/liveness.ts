/**
 * api/kyc-liveness.ts
 *
 * POST /api/kyc-liveness/session  → create a liveness session
 * POST /api/kyc-liveness/result   → get result of a completed session
 *
 * Uses AWS Rekognition FaceLiveness API.
 * The frontend renders the liveness challenge via @aws-amplify/ui-react-liveness.
 * Server creates the session and validates the result — keys never touch the browser.
 */

import { awsPost } from "./aws.js";

export async function livenessHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { action, sessionId } = req.body as { action: "create" | "result"; sessionId?: string };

  try {
    if (action === "create") {
      // Create a new FaceLiveness session
      const data = await awsPost(
        "rekognition",
        "RekognitionService.CreateFaceLivenessSession",
        { Settings: { OutputConfig: { S3Bucket: undefined }, AuditImagesLimit: 2 } }
      ) as { SessionId: string };

      return res.status(200).json({ sessionId: data.SessionId });

    } else if (action === "result") {
      if (!sessionId) return res.status(400).json({ error: "sessionId required" });

      const data = await awsPost(
        "rekognition",
        "RekognitionService.GetFaceLivenessSessionResults",
        { SessionId: sessionId }
      ) as {
        Status:           string;
        Confidence:       number;
        ReferenceImage?:  { Bytes?: string };
      };

      const passed    = data.Status === "SUCCEEDED" && data.Confidence >= 90;
      const imageB64  = data.ReferenceImage?.Bytes ?? null;

      return res.status(200).json({
        passed,
        confidence: data.Confidence,
        status:     data.Status,
        imageB64,   // return liveness-captured selfie for face match
      });

    } else {
      return res.status(400).json({ error: "action must be 'create' or 'result'" });
    }
  } catch (err) {
    console.error("[kyc-liveness]", err);
    return res.status(500).json({ error: String(err) });
  }
}
