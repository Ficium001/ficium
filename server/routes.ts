/**
 * server/routes.ts
 * ─────────────────────────────────────────────────────────────
 * The borrower API's routes: one entry per api/*.ts file, at the same
 * /api/<name> path Vercel served it on, so no frontend URL changes.
 *
 * An explicit list, not a directory scan: what is reachable is reviewable
 * here, and a stray file under api/ never becomes an endpoint by accident.
 * server/routes.test.ts fails if a handler is added to api/ but not here.
 */
import acceptBid from "../api/accept-bid.js";
import account from "../api/account.js";
import chat from "../api/chat.js";
import institutionApply from "../api/institution-apply.js";
import intelligence from "../api/intelligence.js";
import internal from "../api/internal.js";
import keepalive from "../api/keepalive.js";
import kyc from "../api/kyc.js";
import market from "../api/market.js";
import requestActions from "../api/request-actions.js";
import requestBidsBulk from "../api/request-bids-bulk.js";
import requestBids from "../api/request-bids.js";

export type Handler = (req: any, res: any) => unknown;

export const ROUTES: Readonly<Record<string, Handler>> = Object.freeze({
  "/api/accept-bid": acceptBid,
  "/api/account": account,
  "/api/chat": chat,
  "/api/institution-apply": institutionApply,
  "/api/institution-apply/verify": institutionApply,
  "/api/intelligence": intelligence,
  "/api/internal": internal,
  "/api/keepalive": keepalive,
  "/api/kyc": kyc,
  "/api/market": market,
  "/api/request-actions": requestActions,
  "/api/request-bids-bulk": requestBidsBulk,
  "/api/request-bids": requestBids,
});
