/**
 * _lib/handlers/bid-accepted.ts
 *
 * Writes a bid_accepted notification after a consumer accepts a bid.
 * Called from accept-bid.ts after portal-api returns successfully.
 */
import { clientHome } from "../client-home.js";
import { getServiceDb } from "../db.js";

interface AcceptedPayload {
  client_id:        string;
  request_id:       string;
  bid_id:           string;
  institution_name: string;
  rate:             number;   // decimal e.g. 0.02 = 2%
  rate_type:        string;
  amount_offered:   number;
  currency?:        string;
  term_months:      number | null;
  /** Business days the bank promised, or null: no time is promised. */
  contact_days:     number | null;
  /** When the bank must say yes or no, or null: it gives no answer through Ficium. */
  answer_due_at:    string | null;
}

function money(n: number, currency = "MUR"): string {
  if (n >= 1_000_000) return `${currency} ${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${currency} ${Math.round(n / 1_000)}K`;
  return `${currency} ${n.toLocaleString()}`;
}

/** Not knowing it never costs the client the message. */
const zoneOf = (client: string) => clientHome(client).then((h) => h.timezone, () => "UTC");

export async function writeBidAcceptedNotification(p: AcceptedPayload): Promise<void> {
  const db      = getServiceDb();
  const termStr = p.term_months ? ` over ${p.term_months} months` : "";
  const due = p.answer_due_at
    ? new Date(p.answer_due_at).toLocaleDateString("en-GB", { timeZone: await zoneOf(p.client_id), weekday: "short", day: "numeric", month: "short" }) : null;
  const contact = due ? ` It checks your file and answers by ${due}.` : p.contact_days ? ` Expect contact within ${p.contact_days} business day${p.contact_days === 1 ? "" : "s"}.` : "";
  // rate comes as decimal (0.02) from portal-api — convert to percentage for display
  const rateDisplay = (p.rate * 100).toFixed(2);

  try {
    // Idempotent check — use count instead of maybeSingle to avoid throw on no rows
    const { count } = await (db as any)
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", p.client_id)
      .eq("kind", "bid_accepted")
      .eq("metadata->>bid_id", p.bid_id);

    if (count && count > 0) return;

    const { error } = await (db as any).from("notifications").insert({
      user_id:  p.client_id,
      kind:     "bid_accepted",
      title:    due ? `${p.institution_name} is checking your file` : `Offer accepted — ${p.institution_name} will be in touch`,
      body:     `You accepted ${money(p.amount_offered, p.currency)} at ${rateDisplay}% p.a.${termStr}.${contact}`,
      link:     `/requests/${p.request_id}`,
      metadata: { bid_id: p.bid_id, request_id: p.request_id },
    });

    if (error) console.error("[bid-accepted] notification insert error:", error);
  } catch (e) {
    console.error("[bid-accepted] notification failed:", e);
  }
}
