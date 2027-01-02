/**
 * The borrower's activity log (public.audit_events). What this API does itself, it writes down itself;
 * the app reports only what the API can't see, such as signing in (POST /activity).
 */
import type { Db } from "./kernel.js";

const CATEGORY = {
  login: "request.submit",
  login_failed: "request.submit",
  kyc_submitted: "kyc.status_change",
  bid_accepted: "bid.accept",
  financial_profile_created: "request.submit",
  financial_profile_updated: "request.submit",
  request_created: "request.submit",
} as const;

export type Activity = keyof typeof CATEGORY;

interface Entry {
  event: Activity;
  resource?: { type: string; id: string };
  after?: Record<string, unknown>;
  rejected?: boolean;
  note?: string;
}

/** Never fails what the borrower was doing. A lost entry is reported in our own log. */
export async function writeDown(who: { db: Db; me: string; device: string; ip: string | null }, entry: Entry): Promise<void> {
  const { error } = await who.db.rpc("write_client_audit", {
    p_client_id: who.me,
    p_action_category: CATEGORY[entry.event],
    p_event_label: entry.event.replace(/_/g, " "),
    p_resource_type: entry.resource?.type ?? null,
    p_resource_id: entry.resource?.id ?? null,
    p_state_after: entry.after ?? null,
    p_outcome: entry.rejected ? "rejected" : "success",
    p_outcome_note: entry.note ?? null,
    p_actor_device: who.device,
    p_actor_ip: who.ip,
  });
  if (error) console.error(JSON.stringify({ level: "error", msg: "activity_lost", event: entry.event, code: error.code }));
}
