/**
 * api/_lib/handlers/joint-invitation.ts
 *
 * Shared helpers for the joint-request invitation flow:
 *   - secure token generation / hashing (SHA-256, same pattern as
 *     _kyc/setup.ts's hashHex — raw token never touches the DB)
 *   - invitation email
 *
 * Used by: joint-requests.ts
 */
import { randomBytes, createHash } from "crypto";
import { Env } from "../env.js";
import { sendMail } from "../mail.js";

/**
 * Where emailed links point. Was hardcoded to ficium.vercel.app, which the app
 * left when it moved to Cloudflare, so every invitation linked to the old site.
 *
 * Order: PUBLIC_APP_URL (set per environment), else the web app the request
 * came from if it is one of ours, else production. Never a host taken from
 * the request unless it is on the list: an attacker must not be able to make
 * us email a link to their own site.
 */
const KNOWN_APP_ORIGINS = ["https://app.ficium.net", "https://app-uat.ficium.net"];
const DEFAULT_APP_URL = "https://app.ficium.net";

export function appBaseUrl(requestOrigin?: string | null): string {
  const configured = Env.publicAppUrl().replace(/\/+$/, "");
  if (/^https:\/\/[a-z0-9.-]+$/i.test(configured)) return configured;
  if (requestOrigin && KNOWN_APP_ORIGINS.includes(requestOrigin)) return requestOrigin;
  return DEFAULT_APP_URL;
}

/** 32 random bytes, base64url-encoded — goes in the emailed link, never stored. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 of the raw token, as a Postgres bytea hex literal ("\xdeadbeef..."). */
export function hashToken(rawToken: string): string {
  const hex = createHash("sha256").update(rawToken).digest("hex");
  return `\\x${hex}`;
}

function money(n: number, currency = "MUR"): string {
  return `${currency} ${Number(n).toLocaleString()}`;
}

interface InvitationEmailParams {
  toEmail: string;
  inviterName: string;
  productType: string;
  amount: number;
  currency?: string;
  rawToken: string;
  /** How long the link lives (app setting app.invitation_ttl_days). */
  ttlDays?: number;
  /** The Origin of the request that created the invitation (web app only). */
  requestOrigin?: string | null;
}

/** Sends the "you've been invited to a joint request" email. False when it didn't go out. */
export async function sendInvitationEmail(p: InvitationEmailParams): Promise<boolean> {
  const days = p.ttlDays ?? 7;
  const { ok } = await sendMail({
    to: p.toEmail,
    subject: `${p.inviterName} invited you to a joint request on Ficium`,
    paragraphs: [
      `${p.inviterName} has invited you to join a ${p.productType.replace(/_/g, " ")} request for ${money(p.amount, p.currency)} on Ficium.`,
      `If you accept, you are both responsible for it. The link works for ${days} day${days === 1 ? "" : "s"}.`,
    ],
    button: { label: "Review and respond", href: `${appBaseUrl(p.requestOrigin)}/invite/${encodeURIComponent(p.rawToken)}` },
  });
  return ok;
}
