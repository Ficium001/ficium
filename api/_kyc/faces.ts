/**
 * api/kyc-faces.ts
 * POST /api/kyc-faces
 *
 * Manages the Rekognition face collection for cross-user duplicate detection.
 * Actions:
 *   - search: check if a face already exists in the collection
 *   - index:  add a verified face to the collection
 *   - create: initialise the collection (run once)
 */

import { Env } from "../_lib/env.js";
import { awsPost as awsPostService } from "./aws.js";

/** Rekognition call, signed once in ./aws.ts. */
const awsPost = (target: string, body: object) => awsPostService("rekognition", target, body);

export async function facesHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { action, imageB64, clientId } = req.body as {
    action:    "create" | "search" | "index";
    imageB64?: string;
    clientId?: string;
  };

  try {
    if (action === "create") {
      // Initialise collection — call once
      await awsPost("RekognitionService.CreateCollection", { CollectionId: Env.kycFaceCollectionId() });
      return res.status(200).json({ ok: true, message: "Collection created" });

    } else if (action === "search") {
      if (!imageB64) return res.status(400).json({ error: "imageB64 required" });

      const data = await awsPost("RekognitionService.SearchFacesByImage", {
        CollectionId:        Env.kycFaceCollectionId(),
        Image:               { Bytes: imageB64 },
        MaxFaces:            5,
        FaceMatchThreshold:  90,
      }) as { FaceMatches?: Array<{ Face: { ExternalImageId: string }; Similarity: number }> };

      const matches = (data.FaceMatches ?? []).filter(m => m.Face.ExternalImageId !== clientId);

      return res.status(200).json({
        duplicate:  matches.length > 0,
        matches:    matches.map(m => ({
          clientId:   m.Face.ExternalImageId,
          similarity: m.Similarity,
        })),
      });

    } else if (action === "index") {
      if (!imageB64 || !clientId) return res.status(400).json({ error: "imageB64 and clientId required" });

      await awsPost("RekognitionService.IndexFaces", {
        CollectionId:    Env.kycFaceCollectionId(),
        Image:           { Bytes: imageB64 },
        ExternalImageId: clientId,   // store clientId so we can identify who it is
        MaxFaces:        1,
        QualityFilter:   "AUTO",
        DetectionAttributes: [],
      });

      return res.status(200).json({ ok: true });

    } else {
      return res.status(400).json({ error: "action must be create | search | index" });
    }
  } catch (err: unknown) {
    // Collection already exists — not an error
    if (action === "create" && String(err).includes("ResourceAlreadyExistsException")) {
      return res.status(200).json({ ok: true, message: "Collection already exists" });
    }
    // Collection doesn't exist yet for search — not a duplicate
    if (action === "search" && String(err).includes("ResourceNotFoundException")) {
      return res.status(200).json({ duplicate: false, matches: [] });
    }
    console.error("[kyc-faces]", err);
    return res.status(500).json({ error: String(err) });
  }
}
