/**
 * @module requests/api/draft
 * The borrower's unfinished request application (one per borrower, purged 30
 * days after the last change). Saved as they go, so leaving the flow by mistake,
 * or the app closing, loses nothing.
 */
import { api, need } from "@/shared/lib/api";

export const DRAFT_VERSION = 1;

/** Everything on the New request screen that a borrower has chosen or typed. */
export type RequestDraft = {
  v: typeof DRAFT_VERSION;
  stage: string;
  productType: string | null;
  qIndex: number;
  answers: Record<string, string>;
  isJoint: boolean;
  partnerEmail: string;
  deadlineDays: number;
  namedConsent: boolean;
  monthlyAmount: number;
  quizStep: number;
  quizScores: Record<string, number>;
  quizAmount: number;
  bucket: string | null;
  selectedTypes: string[];
  allocationMode: string;
  lineAmounts: Record<string, number>;
  multiPurpose: string;
  multiTermMonths: number;
  wantsMonthly: boolean;
  /** Banks left out of this one request. Absent or null: as on their list. */
  leftOut?: string[] | null;
  /** The offer it began from, if any. */
  postId?: string;
  /** One line for the "unfinished application" banners, e.g. "Vehicle Loan, MUR 500,000". */
  summary?: string;
};

export type SavedDraft = { draft: RequestDraft; updatedAt: string };

/** A draft of the version this app understands, else null (an old shape is dropped, not guessed at). */
export function parseDraft(raw: unknown): RequestDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Partial<RequestDraft>;
  if (d.v !== DRAFT_VERSION || typeof d.stage !== "string" || d.stage === "product") return null;
  if (typeof d.answers !== "object" || d.answers === null) return null;
  return d as RequestDraft;
}

/** Throws when it can't be read: taking that for "no draft" would let a new application replace the saved one. */
export async function loadDraft(): Promise<SavedDraft | null> {
  const data = need(await api.get<{ payload: unknown; updated_at: string } | null>("/request-draft"));
  const draft = parseDraft(data?.payload);
  return data && draft ? { draft, updatedAt: data.updated_at } : null;
}

export async function saveDraft(draft: RequestDraft): Promise<boolean> {
  return !(await api.patch("/request-draft", { payload: draft })).error;
}

export async function deleteDraft(): Promise<void> {
  await api.delete("/request-draft");
}
