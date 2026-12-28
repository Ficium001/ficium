/**
 * Step 5 of the integration contract: the ONE synchronous call (POST /integration/v1/acceptances).
 *
 * The borrower side sends only the identity fields the borrower releases (assembled and audited in the App DB by
 * integration_prepare_acceptance); the portal never reads the borrower database on this path.
 * Retries are safe: an unfinished or failed attempt is re-sent IDENTICALLY with the SAME Idempotency-Key (the
 * consent_ref), so if the portal already accepted and only the reply was lost, it replays its stored answer.
 * Used by api/accept-bid.ts only when INTEGRATION_ACCEPTANCE_ENABLED=true.
 */
import { SIGNATURE_HEADER, sign, validateAcceptanceRequest, validateAcceptanceResponse } from "@ficium/contract";

export interface Prepared {
  anon_borrower_id: string;
  released_identity: Record<string, unknown>;
  consent_ref: string;
  /** The others on a joint request, who agreed to this when they joined (contract 1.20.0). */
  co_applicants?: Record<string, unknown>[] | null;
}

export type ReleaseOutcome = "accepted" | "refused" | "failed";

export interface AcceptanceDeps {
  prepare(clientId: string, requestId: string, bidId: string): Promise<Prepared>;
  /** `given`: when the bank must answer, and within how many business days it calls (contract 1.15.0, 1.14.0). */
  complete(consentRef: string, outcome: ReleaseOutcome, institutionId: string | null, given?: { answerDueAt: string | null; contactDays: number | null }): Promise<void>;
  /** Contract 1.11.0: an anonymous bid's stored name and logo become the real ones once accepted. Best effort. */
  revealInstitution?(bidId: string, name: string, logoUrl: string | null): Promise<void>;
  fetchFn: typeof fetch;
  url: string;
  signingKey: string;
  /** Whose offer it is. Any other name in the answer is not believed. */
  institutionId: string | null;
}

export interface AcceptanceResult {
  status: number;
  reveal?: Record<string, unknown>;
  error?: string;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The bank's own promise (contract 1.14.0), or null: then no time is stated anywhere. */
function contactDays(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30 ? v : null;
}

/** The exact flat shape the legacy endpoint returned, so the browser sees no difference. */
export function toLegacyReveal(r: any): Record<string, unknown> {
  return {
    institution_id: r.institution.institution_id,
    institution_name: r.institution.name,
    legal_name: r.institution.legal_name ?? null,
    contact_person: r.institution.contact_person ?? null,
    contact_email: r.institution.contact_email ?? null,
    contact_phone: r.institution.contact_phone ?? null,
    logo_url: r.institution.logo_url ?? null,
    contact_within_business_days: contactDays(r.institution.contact_within_business_days),
    pipeline_id: r.pipeline_id,
    answer_due_at: r.answer_due_at ?? null,
    rate: r.deal.rate,
    rate_type: r.deal.rate_type ?? "fixed",
    amount_offered: r.deal.amount,
    term_months: r.deal.term_months,
  };
}

export async function acceptViaContract(
  deps: AcceptanceDeps,
  clientId: string,
  requestId: string,
  bidId: string,
): Promise<AcceptanceResult> {
  let prep: Prepared;
  try {
    prep = await deps.prepare(clientId, requestId, bidId);
  } catch (e) {
    const m = msg(e);
    return { status: /not the request owner/.test(m) ? 403 : /not found/.test(m) ? 404 : 422, error: m };
  }

  const body = {
    bid_id: bidId,
    request_id: requestId,
    anon_borrower_id: prep.anon_borrower_id,
    released_identity: prep.released_identity,
    consent_ref: prep.consent_ref,
    ...(prep.co_applicants?.length && { co_applicants: prep.co_applicants }),
  };
  try {
    validateAcceptanceRequest(body);
  } catch (e) {
    await deps.complete(prep.consent_ref, "refused", null);
    return { status: 422, error: `contract: ${msg(e)}` };
  }

  const raw = JSON.stringify(body);
  let res: Response;
  try {
    res = await deps.fetchFn(deps.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [SIGNATURE_HEADER]: sign(raw, deps.signingKey),
        "Idempotency-Key": prep.consent_ref,
      },
      body: raw,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    await deps.complete(prep.consent_ref, "failed", null); // retry re-sends the same call
    return { status: 502, error: `portal unreachable: ${msg(e)}` };
  }

  const text = await res.text();
  if (!res.ok) {
    await deps.complete(prep.consent_ref, res.status >= 500 ? "failed" : "refused", null);
    return { status: res.status, error: text.slice(0, 500) };
  }
  let out: any;
  try {
    out = JSON.parse(text);
    validateAcceptanceResponse(out);
    if (deps.institutionId && out.institution.institution_id !== deps.institutionId) throw new Error("answered for another institution");
  } catch (e) {
    await deps.complete(prep.consent_ref, "failed", null);
    return { status: 502, error: `portal answer outside the contract: ${msg(e)}` };
  }
  await deps.complete(prep.consent_ref, "accepted", out.institution.institution_id, {
    answerDueAt: out.answer_due_at ?? null, contactDays: contactDays(out.institution.contact_within_business_days),
  });
  try {
    await deps.revealInstitution?.(bidId, out.institution.name, out.institution.logo_url ?? null);
  } catch (e) {
    console.error("[acceptance] could not name the institution on an anonymous bid:", msg(e));
  }
  return { status: 200, reveal: toLegacyReveal(out) };
}
