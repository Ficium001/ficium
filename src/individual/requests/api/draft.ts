/**
 * @module requests/api/draft
 * The borrower's unfinished request application (public.request_draft, one per
 * borrower, owner-only by RLS, purged 30 days after the last change). Saved as
 * they go, so leaving the flow by mistake, or the app closing, loses nothing.
 */
import { supabase, getCachedUser } from "@/shared/lib/supabase";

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

export async function loadDraft(): Promise<SavedDraft | null> {
  const { data, error } = await supabase.from("request_draft").select("payload, updated_at").maybeSingle();
  if (error || !data) return null;
  const draft = parseDraft(data.payload);
  return draft ? { draft, updatedAt: data.updated_at as string } : null;
}

export async function saveDraft(draft: RequestDraft): Promise<boolean> {
  const { data: { user } } = await getCachedUser();
  if (!user) return false;
  const { error } = await supabase.from("request_draft")
    .upsert({ client_id: user.id, payload: draft }, { onConflict: "client_id" });
  return !error;
}

export async function deleteDraft(): Promise<void> {
  const { data: { user } } = await getCachedUser();
  if (!user) return;
  await supabase.from("request_draft").delete().eq("client_id", user.id);
}
