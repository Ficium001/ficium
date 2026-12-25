/** Supabase-backed stores for the integration core (service_role only). */
import { chatBodyMatches, ContractError } from "@ficium/contract";
import type { ServiceDb } from "../db.js";
import type { Applier, Envelope, InboxOutcome, OutboxStore } from "./core.js";

export function outboxStore(db: ServiceDb): OutboxStore {
  return {
    async claim(limit) {
      const { data, error } = await db.rpc("integration_claim_batch", { p_limit: limit, p_lease_seconds: 60 });
      if (error) throw new Error(`claim_batch: ${error.message}`);
      return ((data ?? []) as Array<{ id: string; envelope: Envelope }>).map((r) => ({ id: r.id, envelope: r.envelope }));
    },
    async delivered(id) {
      const { error } = await db.rpc("integration_mark_delivered", { p_id: id });
      if (error) throw new Error(`mark_delivered: ${error.message}`);
    },
    async failed(id, err) {
      const { data, error } = await db.rpc("integration_mark_failed", { p_id: id, p_error: err });
      if (error) throw new Error(`mark_failed: ${error.message}`);
      return String(data);
    },
    async deferred(id) {
      const { error } = await db.rpc("integration_defer", { p_id: id });
      if (error) throw new Error(`defer: ${error.message}`);
    },
  };
}

/** Appliers per event type. Add one per type as each migration step lands. */
export function appliers(db: ServiceDb): Record<string, Applier> {
  return {
    ping: async (env) => {
      const { data, error } = await db.rpc("integration_record_inbox", {
        p_event_id: env.id,
        p_type: env.type,
        p_source: env.source,
        p_aggregate_id: env.aggregate_id,
        p_sequence: env.sequence,
      });
      if (error) throw new Error(`record_inbox: ${error.message}`);
      console.log(JSON.stringify({ evt: "integration_ping_received", id: env.id, sequence: env.sequence, outcome: data }));
      return data as InboxOutcome;
    },
    // Step 4 (shadow mode): bids published by the institution side. ONE RPC = one transaction, so the
    // inbox record and the change to integration.bid_shadow commit together or not at all.
    "bid.placed": (env) => applyBid(db, env),
    "bid.updated": (env) => applyBid(db, env),
    "bid.withdrawn": (env) => applyBid(db, env),
    // Contract 1.4+: a deal's document checklist (Phase 2, accepted deals only). The RPC refuses a checklist
    // for any bid other than the one the borrower accepted, and rolls back its inbox record so it can retry.
    // Contract 1.10: a request's bidding window closed (offers / no offers): a notice to the borrower.
    "request.window_closed": async (env) => {
      const { data, error } = await db.rpc("integration_apply_request_window_closed_event", { p_env: env });
      if (error) throw new Error(`apply_request_window_closed_event: ${error.message}`);
      return data as InboxOutcome;
    },
    // Contract 1.10: aggregate market data for the adviser (full snapshot).
    "market.intelligence": async (env) => {
      const { data, error } = await db.rpc("integration_apply_market_intelligence_event", { p_env: env });
      if (error) throw new Error(`apply_market_intelligence_event: ${error.message}`);
      return data as InboxOutcome;
    },
    // Contract 1.9: a bank's chat message. A structured one is checked with the shared contract renderer (1.12:
    // either wording of a condition, so this side can be deployed before the bank side); a body that differs is refused (recorded, not retried). The App DB rules trigger decides the rest.
    "chat.message": async (env) => {
      const d = env.data as { template_code?: string | null; params?: Record<string, unknown>; body?: string };
      let refuse: string | null = null;
      if (d.template_code) {
        try {
          if (!chatBodyMatches(d.template_code, d.params ?? {}, "institution", d.body ?? "")) {
            refuse = "body does not match its template";
          }
        } catch (e) {
          refuse = e instanceof ContractError ? `template: ${e.message}` : String(e);
        }
      }
      const { data, error } = await db.rpc("integration_apply_chat_message_event", { p_env: env, p_refuse: refuse });
      if (error) throw new Error(`apply_chat_message_event: ${error.message}`);
      return (data === "refused" ? "apply" : data) as InboxOutcome;
    },
    // Contract 1.8: one institution declined (anonymous notice; the request stays open to the others).
    "request.declined": async (env) => {
      const { data, error } = await db.rpc("integration_apply_request_declined_event", { p_env: env });
      if (error) throw new Error(`apply_request_declined_event: ${error.message}`);
      return data as InboxOutcome;
    },
    // Contract 1.15: the bank said yes or no to the offer the borrower accepted.
    "acceptance.answered": async (env) => {
      const { data, error } = await db.rpc("integration_apply_acceptance_answered_event", { p_env: env });
      if (error) throw new Error(`apply_acceptance_answered_event: ${error.message}`);
      return data as InboxOutcome;
    },
    // Contract 1.7: a deal's progress (the loan tracker), full state, accepted deals only.
    "deal.progress_updated": async (env) => {
      const { data, error } = await db.rpc("integration_apply_deal_progress_event", { p_env: env });
      if (error) throw new Error(`apply_deal_progress_event: ${error.message}`);
      return data as InboxOutcome;
    },
    "deal.documents_updated": async (env) => {
      const { data, error } = await db.rpc("integration_apply_deal_documents_event", { p_env: env });
      if (error) throw new Error(`apply_deal_documents_event: ${error.message}`);
      return data as InboxOutcome;
    },
  };
}

async function applyBid(db: ServiceDb, env: Envelope): Promise<InboxOutcome> {
  const { data, error } = await db.rpc("integration_apply_bid_event", { p_env: env });
  if (error) throw new Error(`apply_bid_event: ${error.message}`);
  return data as InboxOutcome;
}
