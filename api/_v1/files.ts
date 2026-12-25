/**
 * Files never pass through this API. It decides where a file goes and hands the app a link that is
 * good for that one place, for a short time; the app sends the file there itself. The buckets are
 * private and enforce size and type once more.
 */
import { got, Refusal, type Db } from "./kernel.js";

const EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf", "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

const BUCKETS = {
  "kyc-documents": { types: ["image/jpeg", "image/png", "application/pdf"], say: "Use a JPG or PNG photo, or a PDF." },
  documents: { types: Object.keys(EXTENSION), say: "Use a JPG, PNG or WebP photo, a PDF or a Word file." },
} as const;
type Bucket = keyof typeof BUCKETS;

/** The file's ending, from its type and not its name. Refuses a type the bucket does not take. */
export function endingFor(bucket: Bucket, type: string): string {
  if (!(BUCKETS[bucket].types as readonly string[]).includes(type)) throw new Refusal(422, "FILE_TYPE", BUCKETS[bucket].say);
  return EXTENSION[type];
}

export async function uploadLink(db: Db, bucket: Bucket, path: string): Promise<string> {
  return got(await db.storage.from(bucket).createSignedUploadUrl(path)).signedUrl;
}

export async function readLink(db: Db, bucket: Bucket, path: string, seconds: number): Promise<string> {
  return got(await db.storage.from(bucket).createSignedUrl(path, seconds)).signedUrl;
}
