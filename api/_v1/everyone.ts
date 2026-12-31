/**
 * What is the same for everybody, signed in or not: settings, the product list, the markets page and
 * the oldest phone app still allowed. Kept for a minute, so a busy moment asks the database once.
 */
import { z } from "zod";
import { ServerCache } from "../_lib/cache.js";
import { borrowerDb, got, operation, type Db } from "./kernel.js";

const KEEP_S = 60;
const kept = (name: string, read: (db: Db) => Promise<unknown>) =>
  ServerCache.get(`v1:${name}`, KEEP_S, () => read(borrowerDb(null)));

export const everyone = [
  operation({
    method: "GET", path: "/settings", open: true,
    run: () => kept("settings", async (db) => got(await db.rpc("app_settings"))),
  }),
  operation({
    method: "GET", path: "/countries", open: true,
    run: () => kept("countries", async (db) => got(await db.rpc("open_countries"))),
  }),
  operation({
    // Without a country, as apps from before countries ask: the first one's.
    method: "GET", path: "/catalogue", open: true, input: z.object({ country: z.string().regex(/^[A-Z]{2}$/).optional() }),
    run: ({ input }) => kept(`catalogue:${input.country ?? ""}`, async (db) => got(await db.rpc("product_catalog", { p_country: input.country ?? null }))),
  }),
  operation({
    // Common questions with ready answers, approved in the app admin site.
    method: "GET", path: "/faqs", open: true, input: z.object({ country: z.string().regex(/^[A-Z]{2}$/).optional() }),
    run: ({ input }) => kept(`faqs:${input.country ?? ""}`, async (db) => got(await db.rpc("faqs", { p_country: input.country ?? null }))),
  }),
  operation({
    // What Ficium posts on the Offers tab, with the categories in use. Never a bank's advert.
    method: "GET", path: "/offer-posts", open: true, input: z.object({ country: z.string().regex(/^[A-Z]{2}$/).optional() }),
    run: ({ input }) => kept(`offer-posts:${input.country ?? ""}`, async (db) => got(await db.rpc("offer_posts", { p_country: input.country ?? null }))),
  }),
  operation({
    method: "GET", path: "/release-policy", open: true,
    run: () => kept("release-policy", async (db) =>
      got(await db.from("app_release_policy").select("platform, min_version, store_url"))),
  }),
  operation({
    method: "GET", path: "/markets", open: true,
    run: () => kept("markets", async (db) => {
      const [tickers, fx] = await Promise.all([
        db.from("market_data").select("ticker_id, value, display_value, change_pct, direction, history, fetched_at"),
        // Only what a bank really quoted: worked-out rates must never name a "best bank".
        db.from("market_fx_rates").select("currency_code, bank_name, buy_rate, sell_rate, rate_basis").eq("rate_basis", "live"),
      ]);
      return { tickers: got(tickers), fx: got(fx) };
    }),
  }),
  operation({
    method: "GET", path: "/markets/news", open: true,
    run: () => kept("markets-news", async (db) => {
      const [news, stories] = await Promise.all([
        db.from("market_news")
          .select("id, headline, category, emoji, plain_english, body, scope, source_name, source_url, published_at, related_ticker_id")
          .order("published_at", { ascending: false }).limit(20),
        db.from("market_stories")
          .select("id, emoji, category, related_cta, generated_at, headline_everyday, plain_everyday, detail_everyday, headline_finance, plain_finance, detail_finance")
          .order("generated_at", { ascending: false }).limit(6),
      ]);
      return { news: got(news), stories: got(stories) };
    }),
  }),
];
