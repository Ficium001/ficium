/** What was said to Fixie, the adviser, and what it answered. The answers themselves come from /api/chat. */
import { z } from "zod";
import { got, operation } from "./kernel.js";

const said = z.string().trim().min(1).max(8000);

export const advisor = [
  // Newest first.
  operation({
    method: "GET", path: "/advisor/messages",
    input: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
    run: async ({ db, input }) => got(await db.from("advisor_messages")
      .select("id, role, content, created_at").order("created_at", { ascending: false }).limit(input.limit)),
  }),
  operation({
    method: "POST", path: "/advisor/messages",
    input: z.object({ question: said, answer: said, askedAt: z.number().int().positive() }),
    run: async ({ db, me, input }) => {
      // Each with its own time, so the answer always follows its question. A phone's clock can't put them in the future.
      const now = Date.now();
      const asked = Math.min(input.askedAt, now - 1);
      got(await db.from("advisor_messages").insert([
        { user_id: me, role: "user", content: input.question, created_at: new Date(asked).toISOString() },
        { user_id: me, role: "assistant", content: input.answer, created_at: new Date(now).toISOString() },
      ]));
    },
  }),
  operation({
    method: "DELETE", path: "/advisor/messages",
    run: async ({ db, me }) => { got(await db.from("advisor_messages").delete().eq("user_id", me)); },
  }),
];
