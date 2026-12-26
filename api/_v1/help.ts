/** Asking Ficium for help: a mistake in a sent document, a problem, a question or a complaint. The rules are in the database. */
import { z } from "zod";
import { got, operation } from "./kernel.js";

export const help = [
  operation({
    method: "GET", path: "/help",
    run: async ({ db }) => got(await db.rpc("my_help_requests")),
  }),
  operation({
    method: "POST", path: "/help",
    input: z.object({ kind: z.enum(["document", "problem", "question", "complaint"]), text: z.string().max(4000), documentId: z.uuid().optional() }),
    run: async ({ db, input }) => got(await db.rpc("ask_for_help", { p_kind: input.kind, p_text: input.text, p_document_id: input.documentId ?? null })),
  }),
  operation({
    method: "POST", path: "/help/:id/messages",
    input: z.object({ text: z.string().max(4000) }),
    run: async ({ db, params, input }) => got(await db.rpc("continue_help_request", { p_id: params.id, p_text: input.text })),
  }),
  operation({
    method: "POST", path: "/help/:id/withdraw",
    run: async ({ db, params }) => got(await db.rpc("continue_help_request", { p_id: params.id, p_text: null })),
  }),
];
