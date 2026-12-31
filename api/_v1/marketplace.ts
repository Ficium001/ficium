/** How often Ficium's offers are opened, and what the borrower chose to see on the markets page. The offers themselves: everyone.ts. */
import { z } from "zod";
import { got, operation } from "./kernel.js";

const words = z.array(z.string().max(40)).max(50);

export const marketplace = [
  // One of Ficium's offers was opened. Counted, not written down who.
  operation({
    method: "POST", path: "/offer-posts/:id/opened",
    run: async ({ db, params }) => { got(await db.rpc("count_offer_post", { p_post: params.id })); },
  }),
  // For apps from before Ficium's own offers: banks' adverts. There are none any more.
  operation({
    method: "GET", path: "/offers",
    run: async ({ db }) => got(await db.from("offer_listing").select([
      "id", "institution_name", "category", "product_type", "caption", "headline", "terms", "image_tag", "image_url", "image_alt",
      "is_launch", "launch_window_ends", "published_at", "verified_at", "live_until",
    ].join(", ")).order("published_at", { ascending: false }).limit(100)),
  }),
  operation({
    method: "GET", path: "/market-preferences",
    run: async ({ db, me }) => got(await db.from("market_preferences")
      .select("categories, currencies, scopes, default_mode").eq("user_id", me).maybeSingle()),
  }),
  operation({
    method: "PATCH", path: "/market-preferences",
    input: z.object({ categories: words, currencies: words, scopes: words, defaultMode: z.enum(["everyday", "finance"]) }),
    run: async ({ db, me, input }) => {
      got(await db.from("market_preferences").upsert({
        user_id: me, categories: input.categories, currencies: input.currencies, scopes: input.scopes,
        default_mode: input.defaultMode, updated_at: new Date().toISOString(),
      }));
    },
  }),
];
