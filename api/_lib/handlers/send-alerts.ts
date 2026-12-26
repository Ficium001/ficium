/**
 * Emails that are due (migration alert_emails): claim them, send them, say what became of them.
 * Woken by the database once a minute, only when there is something to send. The database decides what goes,
 * when and in which words; this only sends.
 */
import { getServiceDb } from "../db.js";
import { Env } from "../env.js";
import { sendMail } from "../mail.js";

interface Due {
  ids: string[]; alert: string; count: number; to: string; name: string | null; link: string | null;
  product: string | null; subject: string | null; body: string | null; can_switch_off: boolean;
}

const PRODUCTS: Record<string, string> = {
  personal_loan: "personal loan", mortgage: "home loan", leasing: "vehicle loan", sme_loan: "business loan", business_loan: "business loan",
  credit_card: "credit card", overdraft: "overdraft", fixed_deposit: "deposit", savings_account: "savings", mixed_portfolio: "investment",
};
const BUTTON: Record<string, string> = {
  new_offer: "See the offer", offer_ending: "Compare my offers", bank_answer: "See the answer", bank_late: "See my choices", help: "Read the reply",
  message: "Read the message", id_check: "See the result", money: "Tell us", no_offers: "Open my request",
};

/** Several new offers in one email: "a new offer" becomes "3 new offers", whatever else the admin wrote. */
const counted = (s: string, n: number) => (n > 1 ? s.replace(/\ba new offer\b/gi, `${n} new offers`) : s);

export function compose(d: Due, app: string) {
  const product = (d.product && PRODUCTS[d.product]) || "request";
  const words = (s: string | null) => counted((s ?? "").replaceAll("{product}", product), d.count).trim();
  // Only a page of ours: the link comes from a notification, but an email is for good.
  const link = d.link && /^\/[a-z0-9]/i.test(d.link) ? d.link : "/alerts";
  return {
    to: d.to,
    subject: words(d.subject) || "News from Ficium",
    paragraphs: [`Hello${d.name ? ` ${d.name}` : ""},`, words(d.body) || "There is news about your request. Sign in to see it."],
    button: { label: d.alert === "new_offer" && d.count > 1 ? "See the offers" : BUTTON[d.alert] ?? "Open Ficium", href: app + link },
    footer: d.can_switch_off ? { label: "Choose what we send you", href: `${app}/profile/alerts` } : undefined,
    // Same emails, same key: a second try after a lost answer does not send twice.
    key: `alert-${d.ids[0]}-${d.ids.length}`,
  };
}

export async function handle(_body: unknown, res: any): Promise<void> {
  // Every environment names its own app. Without it UAT would send people to the live site.
  const app = Env.publicAppUrl().replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(app)) {
    console.error(JSON.stringify({ level: "error", msg: "alerts_not_sent", missing: "PUBLIC_APP_URL" }));
    return res.status(503).json({ ok: false, error: "PUBLIC_APP_URL is not set" });
  }
  const db = getServiceDb() as any;
  const { data, error } = await db.rpc("claim_alert_emails", { p_limit: 50 });
  if (error) throw new Error(`claim_alert_emails: ${error.message}`);

  const due = (data ?? []) as Due[];
  const results: { ids: string[]; ok: boolean; error?: string }[] = [];
  for (let i = 0; i < due.length; i += 5) { // the provider allows a few a second
    results.push(...await Promise.all(due.slice(i, i + 5).map(async (d) => ({ ids: d.ids, ...(await sendMail(compose(d, app))) }))));
  }
  if (results.length) {
    const done = await db.rpc("finish_alert_emails", { p_results: results });
    if (done.error) throw new Error(`finish_alert_emails: ${done.error.message}`);
  }
  return res.status(200).json({ ok: true, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });
}
