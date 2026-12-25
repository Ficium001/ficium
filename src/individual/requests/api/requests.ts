import { api } from "@/shared/lib/api";
import { supabase } from "@/shared/lib/supabase";
import { audit } from "@/shared/lib/audit";
import { apiUrl, confirmSensitiveAction } from "@/shared/platform";
import { bidKind, rateRange } from "@/individual/requests/bids/lib/bidFacts";
export { formatProductType } from "@/shared/lib/format";

/* ---------- Types ---------- */

export type ProductType =
  | "sme_loan"
  | "personal_loan"
  | "mortgage"
  | "fixed_deposit"
  | "savings_account"
  | "credit_card"
  | "business_account"
  | "investment_account"
  | "leasing"
  | "overdraft"
  | "business_loan"
  | "equities"
  | "unit_trust"
  | "savings_plan"
  | "government_bonds"
  | "offshore_investment"
  | "mixed_portfolio";

export type RequestStatus =
  | "open" | "closed" | "cancelled" | "accepted" | "expired" | "rejected"
  | "deal_declined"; // the accepted bank declined the deal in its own process

/** Which filter tab a request belongs to: a declined deal sits with the other declines. */
export const statusFilterKey = (s: RequestStatus): RequestStatus => (s === "deal_declined" ? "rejected" : s);

/** Short status label for badges. */
export const statusLabel = (s: RequestStatus): string =>
  s === "deal_declined" || s === "rejected" ? "declined" : s;

export type CreateRequestInput = {
  productType: ProductType;
  amount: number;
  purpose: string;
  preferredTermMonths: number;
  maxRate?: number;
  decisionDeadline?: string;
  // Raw per-product intake answers (risk_appetite, investment_horizon,
  // liquidity, investment_style, target_amount, etc. — shape varies by
  // productType). `purpose` remains the human-readable flattened summary
  // for the anonymized brief; this preserves the same data as structured
  // key/value pairs so downstream consumers don't have to re-parse text.
  productAnswers?: Record<string, string>;
  /** Contract 1.11.0: share my identity with banks that bid with their name. Default no. */
  namedBidderConsent?: boolean;
  /** Items named by the choice above. */
  namedBidderFields?: string[];
  /** Items I agreed every provider sees from posting. */
  shareOnPosting?: string[];
};

export type CreateRequestResult =
  | { ok: true; requestId: string }
  | { ok: false; error: string };

export type RequestDetail = {
  id: string;
  productType: ProductType;
  amount: number;
  purpose: string;
  preferredTermMonths: number;
  maxRate: number | null;
  decisionDeadline: string | null;
  anonymizedBrief: string;
  status: RequestStatus;
  createdAt: string;
  allocations: AllocationLine[] | null; // present only for mixed_portfolio requests
  namedBidderConsent: boolean;
  /** Identifying items every provider sees on this request. */
  sharedOnPosting: string[];
  /** The offer I accepted, or the last one its bank said no to. */
  acceptance: Acceptance | null;
};

export type Acceptance = {
  /** The accepted offer, with the terms it was accepted on. */
  bid: Bid;
  /** When the bank must say yes or no. null: this bank gives no answer through Ficium. */
  dueAt: string | null;
  /** Business days within which it calls after a yes, or null: it promised no time. */
  contactDays: number | null;
  answer: "confirmed" | "declined" | null;
  reason: string | null;
  money: "arrived" | "not_yet" | "different" | null;
  /** Time to ask whether the money arrived. */
  askMoney: boolean;
};

export type AfterAcceptOutcome = "withdrawn" | "not_signed" | "money_arrived" | "money_not_yet" | "money_different";

/** I changed my mind, I didn't sign, or did the money arrive. */
export async function afterAccept(requestId: string, outcome: AfterAcceptOutcome, amount?: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await api.post(`/requests/${requestId}/after-accept`, { outcome, amount });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export type BidBenefit = {
  title:        string;
  value_display: string | null;
  is_guaranteed: boolean;
  cat_code:     string | null;
  /** Contract 1.3.0: the benefit's number, in value_unit. Absent = wording only. */
  value_amount?: number | null;
  /** rate_pa: yearly rate reduction (decimal fraction); fee_fraction: share of a fee; amount: money. */
  value_unit?:   "rate_pa" | "fee_fraction" | "amount" | null;
};

type BidAllocationLine = {
  productType:   string;
  productLabel:  string;
  amountOffered: number;
  rate:          number | null;
  termMonths:    number | null;
};

export type Bid = {
  id: string;
  requestId: string;
  bankId: string;
  institutionName: string;
  rate: number;
  rateType: "fixed" | "variable";
  amountOffered: number;
  termMonths: number;
  conditions: Record<string, unknown> | null;
  status: "submitted" | "accepted" | "rejected" | "expired" | "withdrawn";
  submittedAt: string;
  createdAt: string;
  source: "legacy" | "institution";
  benefits: BidBenefit[];
  // Present only when the institution proposed a per-product split on a
  // mixed_portfolio request - empty for ordinary single-product bids.
  allocations: BidAllocationLine[];
  /** anonymous: the bank chose not to show its name until you accept (contract 1.11.0). */
  institutionDisclosure: "named" | "anonymous";
  /** Your details were sent to this bank because it bid with its name and you agreed. */
  identityShared: boolean;
  /** Last moment you can accept (worked out by the bank side). null on old bids. */
  acceptBy: string | null;
  /** Fees, reference rate and the figures worked out from them. Empty on old bids. */
  terms: BidTerms;
  /** The bank's conditions in words. */
  conditionsText: string | null;
};

type BidTerms = {
  reference?: { label: string; margin_pct: number };
  late_charges?: string;
  quote?: {
    pricing: "instalment_loan" | "revolving" | "pays_customer";
    fees: { label: string; when: "upfront" | "monthly"; amount: number }[];
    upfront_fees: number;
    monthly_fees: number;
    /** Yearly cost with every fee counted, decimal fraction. Loans only. */
    apr?: number;
    apr_method?: "nominal" | "effective";
    /** What this country calls that figure, and how it explains it. Set by Ficium staff. */
    apr_label?: string;
    apr_note?: string;
  };
};

export type Phase2Reveal = {
  institution_id:   string;
  institution_name: string;
  legal_name:       string | null;
  contact_person:   string | null;
  contact_email:    string | null;
  contact_phone:    string | null;
  logo_url:         string | null;
  /** Business days this bank promised to be in touch within; null: it promised no time. */
  contact_within_business_days?: number | null;
};

export type AcceptBidResult =
  | { ok: true;  /** null: accepted, but the bank's details couldn't be read. */ reveal: Phase2Reveal | null }
  | { ok: false; error: string; notConfirmed?: true };


/* ---------- Summary type (used by list views + dashboard) ---------- */

export type RequestSummary = {
  id:          string;
  productType: string;
  amount:      number;
  status:      RequestStatus;
  createdAt:   string;
  bidCount:    number;
  /** Rates offered so far, e.g. "6.50% – 7.00%". */
  rateRange:   string | null;
};

type SummaryRow = { id: string; product_type: string; amount: number; status: RequestStatus; created_at: string };

/* ---------- Get my requests (list) ---------- */

export async function getMyRequests(): Promise<RequestSummary[]> {
  const { data: requests } = await api.get<SummaryRow[]>("/requests");
  if (!requests?.length) return [];

  const ids = requests.map((r) => r.id);
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token ?? "";

  const bidMap = new Map<string, Bid[]>();

  try {
    const r = await fetch(apiUrl("/api/request-bids-bulk"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ requestIds: ids }),
    });
    if (r.ok) {
      const json = await r.json() as { ok: boolean; data?: Record<string, Array<Record<string, unknown>>> };
      const bulkData = json?.ok ? json.data : null;
      for (const [rid, bids] of Object.entries(bulkData ?? {})) bidMap.set(rid, bids.map(mapApiBid));
    }
  } catch { /* bids unavailable — requests still render */ }

  return requests.map((r) => ({
    id:          r.id,
    productType: r.product_type,
    amount:      r.amount,
    status:      r.status,
    createdAt:   r.created_at,
    bidCount:    bidMap.get(r.id)?.length ?? 0,
    rateRange:   rateRange(bidMap.get(r.id) ?? [], bidKind(r.product_type)),
  }));
}

/* ---------- Create request ---------- */

// What banks read before an offer is accepted is written by our server (api/_v1/brief.ts), not here.
export async function createRequest(input: CreateRequestInput): Promise<CreateRequestResult> {
  const { data, error } = await api.post<{ id: string }>("/requests", input);
  return error ? { ok: false, error: error.message } : { ok: true, requestId: data.id };
}

/* ---------- Create multi-product (basket) request ---------- */

export type AllocationMode = "client_specified" | "institution_decides";

type AllocationLine = {
  productType: ProductType;
  amount: number | null; // null = "institution decides this line"
};

export type CreateMultiProductRequestInput = {
  totalAmount: number;
  purpose: string;
  preferredTermMonths: number;
  maxRate?: number;
  decisionDeadline?: string;
  allocationMode: AllocationMode;
  allocations: AllocationLine[]; // must have >= 2 lines
  namedBidderConsent?: boolean;
  /** Items named by the choice above. */
  namedBidderFields?: string[];
  /** Items I agreed every provider sees from posting. */
  shareOnPosting?: string[];
};

export async function createMultiProductRequest({ totalAmount, ...input }: CreateMultiProductRequestInput): Promise<CreateRequestResult> {
  if (input.allocations.length < 2) {
    return { ok: false, error: "A mixed portfolio needs at least 2 products." };
  }
  const { data, error } = await api.post<{ id: string }>("/requests/portfolio", { ...input, amount: totalAmount });
  return error ? { ok: false, error: error.message } : { ok: true, requestId: data.id };
}


/* ---------- Share identity with named bidders (contract 1.11.0) ---------- */

/**
 * Agree (or stop agreeing) that banks bidding with their name receive your name and contact details.
 * Open requests only. Stopping does not recall details already sent to a bank.
 */
export async function setNamedBidderConsent(
  requestId: string, consent: boolean, fields?: string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: res } = await api.patch<{ ok: boolean; error?: string }>(`/requests/${requestId}/sharing`, { consent, fields });
  if (!res?.ok) {
    return { ok: false, error: res?.error === "request_not_open"
      ? "This request is no longer open, so this can't be changed."
      : "Couldn't save your choice. Check your connection and try again." };
  }
  return { ok: true };
}

/* ---------- Cancel an open request ---------- */

const CANCEL_ERRORS: Record<string, string> = {
  request_not_open:  "This request is no longer open, so it can't be cancelled.",
  request_not_found: "We couldn't find this request.",
  not_signed_in:     "Your session has ended. Sign in again and retry.",
};

/**
 * Cancel the caller's own open request. The server checks ownership and status, writes it in the
 * activity log, and the status change reaches every bank through the contract.
 */
export async function cancelRequest(requestId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: res, error } = await api.post<{ ok: boolean; error?: string }>(`/requests/${requestId}/cancel`);
  if (error) return { ok: false, error: "Couldn't cancel this request. Check your connection and try again." };
  if (res?.ok) return { ok: true };
  return { ok: false, error: CANCEL_ERRORS[res?.error ?? ""] ?? "Couldn't cancel this request. Try again shortly." };
}

/* ---------- Relist ---------- */

/**
 * Ask the banks again. An expired or declined request reopens for 14 days; a declined deal becomes a
 * new request. Returns the request that is now open.
 */
export async function relistRequest(
  requestId: string,
): Promise<{ ok: true; requestId: string } | { ok: false; error: string; code?: string }> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(apiUrl("/api/request-actions"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
    // The endpoint reads a POST's action from the body, not from the URL.
    body: JSON.stringify({ action: "relist", requestId }),
  });
  const body = await res.json().catch(() => null) as { error?: unknown; code?: string; data?: { request_id?: unknown } } | null;
  const openId = body?.data?.request_id;
  if (res.ok && typeof openId === "string") return { ok: true, requestId: openId };
  return { ok: false, error: typeof body?.error === "string" ? body.error : "Couldn't relist. Please try again.", code: body?.code };
}


/* ---------- Get single request ---------- */

type DetailRow = {
  id: string; product_type: ProductType; amount: number; purpose: string; preferred_term_months: number; max_rate: number | null;
  decision_deadline: string | null; anonymized_brief: string; status: RequestStatus; created_at: string;
  named_bidder_consent: boolean | null; shared_on_posting: string[] | null;
  allocations: { product_type: ProductType; amount: number | null }[] | null;
  acceptance?: Record<string, unknown> | null;
};

function mapAcceptance(a: Record<string, unknown>, requestId: string): Acceptance {
  return {
    bid: mapApiBid({
      id: a.bid_id, request_id: requestId, institution_id: a.institution_id, institution_name: a.institution_name, rate: a.rate,
      rate_type: a.rate_type, amount_offered: a.amount, term_months: a.term_months, fee_structure: a.terms, submitted_at: a.accepted_at,
    }),
    dueAt:       (a.answer_due_at as string | null) ?? null,
    contactDays: (a.contact_days as number | null) ?? null,
    answer:      (a.answer as Acceptance["answer"]) ?? null,
    reason:      (a.answer_reason as string | null) ?? null,
    money:       (a.money as Acceptance["money"]) ?? null,
    askMoney:    a.ask_money === true,
  };
}

export async function getRequest(id: string): Promise<RequestDetail | null> {
  const { data } = await api.get<DetailRow>(`/requests/${id}`);
  if (!data) return null;

  return {
    id:                  data.id,
    productType:         data.product_type,
    amount:              data.amount,
    purpose:             data.purpose,
    preferredTermMonths: data.preferred_term_months,
    maxRate:             data.max_rate,
    decisionDeadline:    data.decision_deadline,
    anonymizedBrief:     data.anonymized_brief,
    status:              data.status,
    createdAt:           data.created_at,
    allocations:         data.allocations?.map((a) => ({ productType: a.product_type, amount: a.amount })) ?? null,
    namedBidderConsent:  data.named_bidder_consent === true,
    sharedOnPosting:     data.shared_on_posting ?? [],
    acceptance:          data.acceptance ? mapAcceptance(data.acceptance, data.id) : null,
  };
}

const UNIT_MAX = { rate_pa: 0.1, fee_fraction: 1, amount: Infinity } as const;

/** Benefits change the figures shown, so trust only well-formed numbers (contract 1.3.0
 *  limits). Anything else falls back to wording only. */
export function normalizeBenefit(raw: Record<string, unknown>): BidBenefit {
  const unit = raw.value_unit as string | null | undefined;
  const amount = raw.value_amount == null ? NaN : Number(raw.value_amount);
  const valid = unit != null && unit in UNIT_MAX && Number.isFinite(amount)
    && amount > 0 && amount <= UNIT_MAX[unit as keyof typeof UNIT_MAX];
  return {
    title:         String(raw.title ?? ""),
    value_display: (raw.value_display as string | null) ?? null,
    is_guaranteed: raw.is_guaranteed === true,
    cat_code:      (raw.cat_code as string | null) ?? null,
    value_amount:  valid ? amount : null,
    value_unit:    valid ? (unit as BidBenefit["value_unit"]) : null,
  };
}

/** {"notes"} from the portal, {"text"} from Autobid and the API, a plain string from old API bids. */
export function conditionsText(v: unknown): string | null {
  const t = typeof v === "string" ? v : (v as { notes?: unknown; text?: unknown } | null)?.notes ?? (v as { text?: unknown } | null)?.text;
  return typeof t === "string" && t.trim() ? t.trim() : null;
}

/** Why a bank offers less than was asked, in its own words. */
export function counterReason(v: Bid["conditions"]): string | null {
  const t = v?.counter_reason;
  return typeof t === "string" && t.trim() ? t.trim() : null;
}

export function mapApiBid(b: Record<string, unknown>): Bid {
  return {
    id:              b.id as string,
    requestId:       b.request_id as string,
    bankId:          b.institution_id as string,
    institutionName: (b.institution_name as string) ?? "Institution",
    institutionDisclosure: b.institution_disclosure === "anonymous" ? "anonymous" : "named",
    identityShared:  b.identity_shared === true,
    rate:            Number(b.rate) || 0,
    rateType:        (b.rate_type as "fixed" | "variable") ?? "fixed",
    amountOffered:   b.amount_offered as number,
    termMonths:      b.term_months as number,
    conditions:      b.conditions as Record<string, unknown> | null,
    acceptBy:        (b.expires_at as string | null) ?? null,
    terms:           (b.fee_structure as BidTerms | null) ?? {},
    conditionsText:  conditionsText(b.conditions),
    status:          "submitted" as const,
    submittedAt:     b.submitted_at as string,
    createdAt:       b.submitted_at as string,
    source:          "institution" as const,
    benefits:        ((b.benefits as Record<string, unknown>[] | null) ?? []).map(normalizeBenefit),
    allocations:     ((b.allocations as Record<string, unknown>[]) ?? []).map(a => ({
      productType:   a.product_type as string,
      productLabel:  a.product_label as string,
      amountOffered: Number(a.amount_offered) || 0,
      rate:          a.rate != null ? Number(a.rate) : null,
      termMonths:    a.term_months != null ? Number(a.term_months) : null,
    })),
  };
}

/* ---------- Get bids for many requests at once (bulk) ---------- */
// Used to avoid an N-request waterfall on the dashboard — one call fetches
// full Bid[] for every open request, instead of useRequestBids firing
// per-request after useMyRequests resolves.

export async function getBidsForRequests(
  requestIds: string[],
): Promise<Record<string, Bid[]>> {
  if (requestIds.length === 0) return {};

  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token ?? "";

  try {
    const r = await fetch(apiUrl("/api/request-bids-bulk"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ requestIds }),
    });
    if (!r.ok) return {};

    const json = await r.json() as { ok: boolean; data?: Record<string, Array<Record<string, unknown>>> };
    const bulkData = json?.ok ? json.data : null;
    if (!bulkData) return {};

    const out: Record<string, Bid[]> = {};
    for (const [rid, bids] of Object.entries(bulkData)) {
      out[rid] = bids.map(mapApiBid);
    }
    return out;
  } catch {
    return {};
  }
}

/* ---------- Get bids for a request ---------- */

export async function getRequestBids(requestId: string): Promise<Bid[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token ?? "";

  let data: Array<Record<string, unknown>> | null = null;
  try {
    const r = await fetch(apiUrl(`/api/request-bids?requestId=${encodeURIComponent(requestId)}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (r.ok) {
      const json = await r.json();
      data = json?.ok ? json.data : null;
    }
  } catch { data = null; }

  if (!data) return [];

  return data.map(mapApiBid);
}

/* ---------- Accept a bid ---------- */

export async function acceptBid(
  bidId:     string,
  requestId: string,
): Promise<AcceptBidResult> {
  // Accepting reveals the borrower's identity to the bank: on the phone app the
  // device owner confirms it first (no-op on the web).
  if (!(await confirmSensitiveAction("Confirm you want to accept this offer"))) {
    return { ok: false, error: "Not confirmed. Your offer has not been accepted.", notConfirmed: true };
  }
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token ?? "";

  try {
    const res = await fetch(apiUrl("/api/accept-bid"), {
      method:  "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization:  `Bearer ${token}`,
      },
      body: JSON.stringify({ requestId, bidId }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string };
      return { ok: false, error: body.error ?? `HTTP ${res.status}` };
    }

    // From here the bank has the acceptance: an unreadable answer must never be shown as a failure.
    const body = await res.json().catch(() => null) as { data?: Phase2Reveal } | null;
    await audit.bidAccepted(bidId, requestId);
    return { ok: true, reveal: body?.data?.institution_name ? body.data : null };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
