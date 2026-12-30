/** Chats with Fixie, the adviser: what a client asked and what it answered. The answers themselves come from /api/chat. */
import { z } from "zod";
import { got, operation, Refusal } from "./kernel.js";

const said = z.string().trim().min(1).max(8000);

export const advisor = [
  // The chats, newest first. `before` is the last_at of the last one shown: the ones older than that.
  operation({
    method: "GET", path: "/advisor/chats",
    input: z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.iso.datetime({ offset: true }).optional() }),
    run: async ({ db, me, input }) => {
      const mine = db.from("advisor_chats").select("id, title, last_at").eq("user_id", me);
      return got(await (input.before ? mine.lt("last_at", input.before) : mine).order("last_at", { ascending: false }).limit(input.limit));
    },
  }),
  // One chat in the order it was said: the last 200 messages.
  operation({
    method: "GET", path: "/advisor/chats/:id",
    run: async ({ db, me, params }) => {
      const messages: unknown[] = got(await db.from("advisor_messages").select("id, role, content, created_at")
        .eq("user_id", me).eq("chat_id", params.id).order("created_at", { ascending: false }).limit(200));
      if (messages.length === 0) throw new Refusal(404, "NOT_FOUND", "We couldn't find this chat.");
      return messages.reverse();
    },
  }),
  operation({
    method: "DELETE", path: "/advisor/chats/:id",
    run: async ({ db, me, params }) => { got(await db.from("advisor_chats").delete().eq("user_id", me).eq("id", params.id)); },
  }),
  operation({
    method: "POST", path: "/advisor/messages",
    // The app makes chatId, so a chat has its address from the first question. An app from before chats sends none: the
    // database then goes on with the last one, or starts one (migration advisor_chats).
    input: z.object({ question: said, answer: said, askedAt: z.number().int().positive(), chatId: z.uuid().optional() }),
    run: async ({ db, me, input }) => {
      // Each with its own time, so the answer always follows its question. A phone's clock can't put them in the future.
      const now = Date.now();
      const asked = Math.min(input.askedAt, now - 1);
      const chat_id = input.chatId ?? null;
      got(await db.from("advisor_messages").insert([
        { user_id: me, chat_id, role: "user", content: input.question, created_at: new Date(asked).toISOString() },
        { user_id: me, chat_id, role: "assistant", content: input.answer, created_at: new Date(now).toISOString() },
      ]));
    },
  }),
  // A common question was opened, or Fixie asked about it afterwards. Counted, not written down who.
  operation({
    method: "POST", path: "/faqs/:id/use",
    input: z.object({ asked: z.boolean() }),
    run: async ({ db, params, input }) => { got(await db.rpc("count_faq", { p_faq: params.id, p_asked: input.asked })); },
  }),
  // For apps from before chats: everything as one conversation, newest first, and all of it deleted.
  operation({
    method: "GET", path: "/advisor/messages",
    input: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
    run: async ({ db, input }) => got(await db.from("advisor_messages")
      .select("id, role, content, created_at").order("created_at", { ascending: false }).limit(input.limit)),
  }),
  operation({
    method: "DELETE", path: "/advisor/messages",
    run: async ({ db, me }) => { got(await db.from("advisor_chats").delete().eq("user_id", me)); },
  }),
];
