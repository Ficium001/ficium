/** Supabase-backed stores for the integration core (service_role only). */
import { chatBodyMatches, ContractError } from "@ficium/contract";
import type { ServiceDb } from "../db.js";
import type { Applier, Envelope, InboxOutcome, OutboxStore } from "./core.js";

/** One receiver's queue: events in order, with that receiver's own retries. */
export function outboxStore(db: ServiceDb, bank: string): OutboxStore {
  return {
    async claim(limit) {
      const { data, error } = await db.rpc("integration_claim_batch", { p_limit: limit, p_lease_seconds: 60, p_bank: bank });
      if (error) throw new Error(`claim_batch: ${error.message}`);
      return ((data ?? []) as Array<{ id: string; envelope: Envelope }>).map((r) => ({ id: r.id, envelope: r.envelope }));
    },
    async delivered(id) {
      const { error } = await db.rpc("integration_mark_delivered", { p_id: id, p_bank: bank });
      if (error) throw new Error(`mark_delivered: ${error.message}`);
    },
    async failed(id, err) {
      const { data, error } = await db.rpc("integration_mark_failed", { p_id: id, p_error: err, p_bank: bank });
      if (error) throw new Error(`mark_failed: ${error.message}`);
      return String(data);
    },
    async deferred(id) {
      const { error } = await db.rpc("integration_defer", { p_id: id, p_bank: bank });
      if (error) throw new Error(`defer: ${error.message}`);
    },
  };
}

/**
 * What we take from a bank's API. One RPC for all of it (integration_apply): in ONE transaction it checks that
 * the event is that bank's to send, records it in the inbox and applies it.
 */
const TYPES = [
  "ping",
  "bid.placed", "bid.updated", "bid.withdrawn",
  "chat.message",                 // 1.9
  "request.declined",             // 1.8: an anonymous notice; the request stays open to the others
  "request.window_closed",        // 1.10
  "market.intelligence",          // 1.10: aggregate figures for the adviser
  "market.institutions",          // 1.21: the banks a client can choose from
  "deal.documents_updated",       // 1.4: accepted deals only
  "deal.progress_updated",        // 1.7: accepted deals only
  "acceptance.answered",          // 1.15: the bank's yes or no to an accepted offer
] as const;

export function appliers(db: ServiceDb, bank: string): Record<string, Applier> {
  const apply: Applier = async (env) => {
    const { data, error } = await db.rpc("integration_apply", { p_bank: bank, p_env: env, p_refuse: env.type === "chat.message" ? refusal(env) : null });
    if (error) throw new Error(`apply ${env.type}: ${error.message}`);
    return (data === "refused" ? "apply" : data) as InboxOutcome;
  };
  return Object.fromEntries(TYPES.map((t) => [t, apply]));
}

/**
 * A structured message must read exactly as its template (1.12: either wording of a condition, so this side can
 * be deployed before the bank side). One that differs is recorded and refused, not retried. The App DB's rules
 * decide the rest.
 */
function refusal(env: Envelope): string | null {
  const d = env.data as { template_code?: string | null; params?: Record<string, unknown>; body?: string };
  if (!d.template_code) return null;
  try {
    return chatBodyMatches(d.template_code, d.params ?? {}, "institution", d.body ?? "") ? null : "body does not match its template";
  } catch (e) {
    return e instanceof ContractError ? `template: ${e.message}` : String(e);
  }
}
