/**
 * api/request-actions.ts
 * Actions on a request that involve someone else: the bank, or a co-applicant.
 *
 * Routes (GET: ?action= in the URL. POST: { action } in the body; the URL is ignored):
 *   GET  ?action=tracker&requestId=            → loan pipeline tracker
 *   POST { action: "relist", ... }             → relist an expired/declined request (a declined deal relists as a new request)
 *   GET  ?action=invitation-preview&token=     → public invite preview (no auth)
 *   GET  ?action=couple                        → caller's couple + joint requests
 *   GET  ?action=joint&requestId=              → who my request waits for
 *   POST { action: "joint-alone" | "joint-leave", requestId } → post without the partner / leave as the partner
 *   POST { action: "invitation-create", ... }  → invite a co-applicant
 *   POST { action: "invitation-respond", ... } → accept/decline an invitation
 *   POST { action: "invitation-revoke", ... }  → cancel a pending invitation
 *   POST { action: "chat-send", ... }          → a message to one lender (rendered with the contract)
 *   GET  ?action=chat-threads&requestId=       → the caller's conversations on a request, and the questions that fit it
 *   GET  ?action=portfolio                     → the borrower's deals, from this side's own deal progress
 *   GET  ?action=documents&requestId=          → the bank's document request, with vault matches
 *   POST { action: "document-send", ... }      → send a vault document to the bank (interface API)
 *
 * invitation-preview is the one public (unauthenticated) route — it's shown
 * on /invite/:token before the invitee has logged in — so the auth gate
 * below is skipped specifically for that action, not globally.
 */
import { Env }                        from "./_lib/env.js";
import { Response }                   from "./_lib/response.js";
import { requireUser, sendAuthError } from "./_lib/auth.js";
import { getServiceDb }               from "./_lib/db.js";
import { invitationPreview, invitationCreate, invitationRespond, invitationRevoke, getCouple, jointState, jointStep } from "./_lib/handlers/joint-requests.js";
import { listDocuments, sendDocument } from "./_lib/handlers/deal-documents.js";
import { apiOfBid } from "./_lib/integration/banks.js";
import { chatTemplates, renderChatMessage, ContractError } from "@ficium/contract";
import { handleCors }                 from "./_lib/cors.js";
import { traffic } from "./_lib/api-traffic.js";

export const config = { runtime: "nodejs" };

export default async function handler(req: any, res: any): Promise<void> {
  if (handleCors(req, res)) return;
  try {
    return await route(req, res);
  } catch (e: unknown) {
    // Our own log gets the detail; the caller never does (it can name tables and files).
    console.error("[request-actions] UNCAUGHT:", e instanceof Error ? e.stack : String(e));
    return Response.error(res, "Something went wrong. Please try again.", 500, "UNEXPECTED");
  }
}

async function route(req: any, res: any): Promise<void> {
  const action = (req.method === "GET"
    ? req.query?.action
    : (req.body ?? {}).action) as string | undefined;

  // ── Public route — no auth, invitee may not have an account yet ──────────
  if (action === "invitation-preview") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    return invitationPreview(req, res);
  }

  // ── Every other action requires a valid session ───────────────────────────
  let consumerId: string;
  try {
    const user = await requireUser(req);
    consumerId = user.id;
  } catch (e) {
    if (sendAuthError(res, e)) return;
    return Response.error(res, "Auth check failed", 500, "AUTH_ERROR");
  }

  // ── GET ?action=tracker ────────────────────────────────────────────────────
  // From the borrower side's own copy of the deal (deal.progress_updated, contract 1.7). No call to the
  // portal: the old call sent the borrower's account id to portal-api.
  if (action === "tracker") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    const requestId = req.query?.requestId as string | undefined;
    if (!requestId) return Response.error(res, "Missing requestId", 400, "MISSING_PARAM");
    const { data, error } = await (getServiceDb() as any).rpc("integration_deal_progress_for", {
      p_client_id: consumerId, p_request_id: requestId,
    });
    if (error) return Response.error(res, "Couldn't load your deal's progress", 500, "TRACKER_ERROR");
    return Response.ok(res, data ?? { status: "pending", stages: [], message: "Pipeline not yet created." });
  }

  // ── GET action=portfolio ───────────────────────────────────────────────────
  // From this side's own copy of each deal (deal.progress_updated). The browser used to call portal-api
  // directly (verified against this app's auth there), and it never returned anything.
  if (action === "portfolio") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    const { data, error } = await (getServiceDb() as any).rpc("integration_portfolio_for", { p_client_id: consumerId });
    if (error) return Response.error(res, "Couldn't load your portfolio", 500, "PORTFOLIO_ERROR");
    return Response.ok(res, { facilities: data ?? [] });
  }

  // ── GET ?action=chat-threads ───────────────────────────────────────────────
  if (action === "chat-threads") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    const requestId = req.query?.requestId as string | undefined;
    if (!requestId) return Response.error(res, "Missing requestId", 400, "MISSING_PARAM");
    const { data, error } = await (getServiceDb() as any).rpc("integration_chat_threads_for", {
      p_client_id: consumerId, p_request_id: requestId,
    });
    if (error) return Response.error(res, "Couldn't load your conversations", 500, "CHAT_ERROR");
    if (!data) return Response.error(res, "Request not found", 404, "NOT_FOUND");
    return Response.ok(res, {
      identity_shared: data.identity_shared,
      threads: data.threads,
      questions: chatTemplates("borrower", data.product_type).map((t) => ({ code: t.code, label: t.label })),
    });
  }

  // ── POST action=chat-send ──────────────────────────────────────────────────
  // Borrowers no longer insert chat rows from the browser (the body was rendered there and never checked).
  // The server renders a structured message with the shared contract renderer; the App DB records it (its rules
  // trigger applies) and emits chat.message to the lender in the same transaction.
  if (action === "chat-send") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const uuid = /^[0-9a-f-]{36}$/i;
    if (![b.requestId, b.institutionId].every((v) => typeof v === "string" && uuid.test(v))) {
      return Response.error(res, "Invalid message", 400, "INVALID_INPUT");
    }
    let body: string;
    let templateCode: string | null = null;
    let params: Record<string, unknown> = {};
    if (typeof b.templateCode === "string" && b.templateCode) {
      try {
        const out = renderChatMessage(b.templateCode, (b.params as Record<string, unknown>) ?? {}, "borrower");
        body = out.body;
        params = out.params;
        templateCode = b.templateCode;
      } catch (e) {
        return Response.error(res, e instanceof ContractError ? e.message : "Invalid message", 422, "TEMPLATE");
      }
    } else {
      body = typeof b.body === "string" ? b.body.trim() : "";
      if (!body || body.length > 2000) return Response.error(res, "Write a message (up to 2000 characters)", 422, "BODY");
    }
    const { data, error } = await (getServiceDb() as any).rpc("integration_send_borrower_message", {
      p_client_id: consumerId, p_request_id: b.requestId, p_institution_id: b.institutionId,
      p_template_code: templateCode, p_params: params, p_body: body,
    });
    if (error) {
      if (/CHAT_NOT_YOURS/.test(error.message)) return Response.error(res, "Request not found", 404, "NOT_FOUND");
      if (/CHAT_NO_OFFER/.test(error.message)) {
        return Response.error(res, "This offer has ended, so the provider can no longer answer here", 409, "CHAT_NO_OFFER");
      }
      // The rules trigger: closed thread, free text before acceptance, wrong template side.
      return Response.error(res, error.message.split("\n")[0], 409, "CHAT_RULE");
    }
    return Response.ok(res, data);
  }

  // ── Bank document requests (contract 1.6, through the interface API) ────────
  if (action === "documents") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    const requestId = req.query?.requestId as string | undefined;
    if (!requestId) return Response.error(res, "Missing requestId", 400, "MISSING_PARAM");
    const out = await listDocuments(getServiceDb(), consumerId, requestId);
    return Response.ok(res, out.body);
  }
  if (action === "document-send") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const uuid = /^[0-9a-f-]{36}$/i;
    if (![b.requestId, b.requirementId, b.vaultDocumentId].every((v) => typeof v === "string" && uuid.test(v))
        || (b.source !== "vault" && b.source !== "new")
        || (b.documentDate != null && !(typeof b.documentDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.documentDate)))) {
      return Response.error(res, "Invalid document request", 400, "INVALID_INPUT");
    }
    if (await traffic.paused("integration.documents_out")) {
      traffic.record("integration.documents_out", "blocked");
      await traffic.flushIfDue();
      return Response.error(res, "Sending documents is paused for a moment. Nothing was sent. Try again shortly.", 503, "DOCUMENTS_PAUSED");
    }
    const db = getServiceDb();
    const out = await sendDocument(db, {
      enabled: Env.integrationDocumentsEnabled(),
      apiOfBid: (bidId) => apiOfBid(db, bidId),
      fetchFn: traffic.fetch("integration.documents_out"),
    }, consumerId, {
      requestId: b.requestId as string, requirementId: b.requirementId as string,
      vaultDocumentId: b.vaultDocumentId as string, source: b.source as "vault" | "new",
      documentDate: (b.documentDate as string | undefined) ?? null,
    });
    return out.status === 200 ? Response.ok(res, out.body)
      : Response.error(res, String((out.body as { error?: string }).error ?? "Failed"), out.status, "DOCUMENT_SEND");
  }

  // ── POST action=relist ─────────────────────────────────────────────────────
  // On the borrower's own side; the request events tell the portal (no direct link). The old path called a
  // portal endpoint that never existed, so every relist failed.
  if (action === "relist") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    const { requestId } = (req.body ?? {}) as { requestId?: string };
    if (!requestId) return Response.error(res, "Missing requestId", 400, "MISSING_PARAM");
    const { data, error } = await (getServiceDb() as any).rpc("relist_request", {
      p_client_id: consumerId, p_request_id: requestId,
    });
    if (error) {
      if (/RELIST_NOT_FOUND/.test(error.message)) return Response.error(res, "Request not found", 404, "NOT_FOUND");
      if (/RELIST_ALREADY_DONE/.test(error.message)) {
        return Response.error(res, "This request has already been relisted", 409, "ALREADY_RELISTED");
      }
      if (/RELIST_JOINT_NOT_SUPPORTED/.test(error.message)) {
        return Response.error(res, "A joint request needs a new request so every applicant can consent", 409, "JOINT_RELIST");
      }
      if (/RELIST_NOT_ALLOWED/.test(error.message)) {
        return Response.error(res, "Only an expired or declined request can be relisted", 409, "NOT_ALLOWED");
      }
      if (error.hint === "kyc_required") return Response.error(res, error.message, 403, "KYC_REQUIRED");
      if (error.hint === "income_required") return Response.error(res, error.message, 403, "INCOME_REQUIRED");
      return Response.error(res, "Couldn't relist the request", 500, "RELIST_ERROR");
    }
    return Response.ok(res, data);
  }


  // ── GET action=couple ───────────────────────────────────────────────────
  if (action === "couple") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    return getCouple(consumerId, res);
  }

  // ── Joint request: who it waits for, go ahead alone, leave ───────────────
  if (action === "joint") {
    if (req.method !== "GET") return Response.methodNotAllowed(res, ["GET"]);
    return jointState(req.query?.requestId, consumerId, res);
  }
  if (action === "joint-alone" || action === "joint-leave") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    return jointStep(action === "joint-alone" ? "go_ahead_alone" : "leave_joint_request", req.body ?? {}, consumerId, res);
  }

  // ── POST action=invitation-create ───────────────────────────────────────
  if (action === "invitation-create") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    return invitationCreate(req.body ?? {}, consumerId, res, typeof req.headers?.origin === "string" ? req.headers.origin : null);
  }

  // ── POST action=invitation-respond ──────────────────────────────────────
  if (action === "invitation-respond") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    return invitationRespond(req.body ?? {}, consumerId, res);
  }

  // ── POST action=invitation-revoke ───────────────────────────────────────
  if (action === "invitation-revoke") {
    if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);
    return invitationRevoke(req.body ?? {}, consumerId, res);
  }

  return Response.error(res, "Unknown action", 400, "UNKNOWN_ACTION");
}
