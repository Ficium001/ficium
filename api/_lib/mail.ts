/**
 * Email out of the borrower app, through Resend: one look, one sender, one place to escape what people typed.
 * Counted (and pausable) as the "mail.out" channel in the admin site.
 */
import { traffic, outcomeForStatus } from "./api-traffic.js";
import { Env } from "./env.js";

const SENDER = "Ficium <no-reply@ficium.net>";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface Mail {
  to: string;
  subject: string;
  /** Plain sentences, one paragraph each. Never HTML. */
  paragraphs: string[];
  button: { label: string; href: string };
  /** Under the message, e.g. where to switch this email off. */
  footer?: { label: string; href: string };
  /** The same key within a day sends once, however often it is asked. */
  key?: string;
}

const NEVER = "Ficium never asks for your password or a code by email, text or phone.";

export function render(m: Mail): { html: string; text: string } {
  const p = (t: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#0A0A1A;">${esc(t)}</p>`;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:#FAFAFD;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:20px;">
      <tr><td style="padding:32px 32px 8px;font-size:22px;font-weight:800;color:#2A1FE6;">Ficium</td></tr>
      <tr><td style="padding:16px 32px 32px;">
        ${m.paragraphs.map(p).join("\n        ")}
        <a href="${esc(m.button.href)}" style="display:inline-block;margin:8px 0 24px;background:#2A1FE6;color:#fff;font-weight:700;font-size:16px;padding:14px 28px;border-radius:999px;text-decoration:none;">${esc(m.button.label)}</a>
        <p style="margin:0;padding-top:16px;border-top:1px solid #E8E8F0;font-size:14px;line-height:1.5;color:#5A5A72;">${NEVER}</p>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;font-size:13px;color:#5A5A72;">${m.footer ? `<a href="${esc(m.footer.href)}" style="color:#5A5A72;">${esc(m.footer.label)}</a> &middot; ` : ""}Ficium Ltd, Mauritius</p>
  </td></tr></table>
</body></html>`;
  const text = [...m.paragraphs, `${m.button.label}: ${m.button.href}`, NEVER, ...(m.footer ? [`${m.footer.label}: ${m.footer.href}`] : []), "Ficium Ltd, Mauritius"].join("\n\n");
  return { html, text };
}

/** Never throws. The error is short and holds nobody's address. */
export async function sendMail(m: Mail): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Env.emailAllowed()) return { ok: false, error: "emails are off on this country's site" };
  const apiKey = Env.resendApiKey();
  if (!apiKey) {
    console.error(JSON.stringify({ level: "error", msg: "mail_not_configured", missing: "RESEND_API_KEY" }));
    return { ok: false, error: "RESEND_API_KEY is not set" };
  }
  if (await traffic.paused("mail.out")) {
    traffic.record("mail.out", "blocked");
    return { ok: false, error: "paused in the admin site" };
  }
  const started = Date.now();
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(m.key && { "Idempotency-Key": m.key }) },
      // A line break in a subject would start another header; people's names end up in here.
      body: JSON.stringify({ from: Env.emailFrom() || SENDER, to: [m.to], subject: m.subject.replace(/\s+/g, " ").slice(0, 200), ...render(m) }),
      signal: AbortSignal.timeout(10_000),
    });
    traffic.record("mail.out", outcomeForStatus(res.status), Date.now() - started, res.ok ? undefined : `HTTP ${res.status}`);
    if (res.ok) return { ok: true };
    console.error(JSON.stringify({ level: "error", msg: "mail_refused", status: res.status, detail: (await res.text().catch(() => "")).slice(0, 200) }));
    return { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    traffic.record("mail.out", "network_error", Date.now() - started, (e as Error).name);
    return { ok: false, error: (e as Error).name };
  }
}
