/**
 * Mobile app monitoring for the app admin site, borrower side: POST /api/internal?op=admin-app
 *
 * Same channel and keys as admin-kyc and admin-clients (HMAC-signed with ADMIN_SYNC keys, 300 s
 * window). The admin site never connects to this database: it gets one service_role-only read
 * that returns the release policy as applied here and how many borrowers used each app version
 * recently. Totals only: no borrower is identified.
 * Changing the policy comes back through admin-sync (topic app.release_policy_changed), never here.
 *
 *   { "action": "stats" } -> { stats: { generated_at, policy: [...], versions: [...] } }
 *   { "action": "traffic" } -> { traffic: { generated_at, window_hours, channels: [...] } }   (API traffic page)
 *   { "action": "marketplace", "days": 7|30|90|365 } -> { marketplace: { funnel, hours_to_first_bid, ... } }
 *     (Marketplace page: the request → bid → acceptance funnel. Totals only, no borrower, request or bank.)
 *   { "action": "faqs" } -> { faqs: { "<id>": { opened, asked } } }   (Common questions page, last 30 days)
 *   { "action": "offers", "days": 0|7|30|90|365, "post"?: "<id>" } -> { offers: { posts: { "<id>": { viewed, people, opened, ... } }, days: [...] } }
 *     (Offers page: from seen to a finished deal. 0 is since each was first shown, without the days. Totals only, nobody is named.)
 * A pause or resume of an API channel comes back through admin-sync (topic api.channel_policy_changed).
 */
import { ContractError, verify } from "@ficium/contract";
import type { Result } from "./core.js";

const MAX_BODY = 256;

export type AdminAppDeps = {
  stats: () => Promise<Record<string, unknown>>;
  traffic?: () => Promise<Record<string, unknown>>;
  marketplace?: (days: MarketplaceDays) => Promise<Record<string, unknown>>;
  faqs?: () => Promise<Record<string, unknown>>;
  offers?: (days: OfferDays, post: string | null) => Promise<Record<string, unknown>>;
};

export const MARKETPLACE_DAYS = [7, 30, 90, 365] as const;
export type MarketplaceDays = (typeof MARKETPLACE_DAYS)[number];
const OFFER_DAYS = [0, ...MARKETPLACE_DAYS] as const;
type OfferDays = (typeof OFFER_DAYS)[number];

const err = (status: number, error: string): Result => ({ status, body: { error } });

export async function receiveAdminApp(
  raw: Buffer, signatureHeader: string, verifyKeys: string[], deps: AdminAppDeps, now?: number,
): Promise<Result> {
  if (verifyKeys.length === 0) return err(503, "admin_sync_disabled");
  if (raw.length > MAX_BODY) return err(413, "body_too_large");
  try {
    verify(signatureHeader, raw, verifyKeys, now);
  } catch (e) {
    if (e instanceof ContractError) return err(401, "bad_signature");
    throw e;
  }
  let b: { action?: unknown; days?: unknown; post?: unknown };
  try { b = JSON.parse(raw.toString("utf8")); } catch { return err(422, "invalid_json"); }

  if (b?.action === "stats") return { status: 200, body: { stats: await deps.stats() } };
  if (b?.action === "traffic" && deps.traffic) return { status: 200, body: { traffic: await deps.traffic() } };
  if (b?.action === "faqs" && deps.faqs) return { status: 200, body: { faqs: await deps.faqs() } };
  if (b?.action === "offers" && deps.offers) {
    const days = (OFFER_DAYS as readonly unknown[]).includes(b.days) ? (b.days as OfferDays) : null;
    if (days === null) return err(422, "invalid_days");
    const post = b.post ?? null;   // that one alone
    if (post !== null && !(typeof post === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(post))) return err(422, "invalid_post");
    return { status: 200, body: { offers: await deps.offers(days, post) } };
  }
  if (b?.action === "marketplace" && deps.marketplace) {
    const days = (MARKETPLACE_DAYS as readonly unknown[]).includes(b.days) ? (b.days as MarketplaceDays) : null;
    if (days === null) return err(422, "invalid_days");
    return { status: 200, body: { marketplace: await deps.marketplace(days) } };
  }
  return err(422, "unknown_action");
}
