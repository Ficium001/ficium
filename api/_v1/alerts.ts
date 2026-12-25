/** The borrower's notifications. */
import { z } from "zod";
import { got, operation } from "./kernel.js";

const readNow = () => ({ read_at: new Date().toISOString() });

export const alerts = [
  operation({
    method: "GET", path: "/notifications",
    input: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
    run: async ({ db, input }) => got(await db.from("notifications")
      .select("id, kind, title, body, link, read_at, created_at")
      .order("created_at", { ascending: false }).limit(input.limit)),
  }),
  operation({
    method: "GET", path: "/notifications/unread",
    run: async ({ db }) => {
      const r = await db.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
      got(r);
      return { count: r.count ?? 0 };
    },
  }),
  operation({
    method: "POST", path: "/notifications/read",
    run: async ({ db }) => { got(await db.from("notifications").update(readNow()).is("read_at", null)); },
  }),
  operation({
    method: "POST", path: "/notifications/:id/read",
    run: async ({ db, params }) => {
      got(await db.from("notifications").update(readNow()).eq("id", params.id).is("read_at", null));
    },
  }),
  operation({
    method: "DELETE", path: "/notifications",
    run: async ({ db, me }) => { got(await db.from("notifications").delete().eq("user_id", me)); },
  }),
];
