/** The borrower's requests: the unfinished one, posting, following, sharing, cancelling, and the messages on them. */
import { z } from "zod";
import { writeDown } from "./audit.js";
import { briefFor, portfolioBriefFor } from "./brief.js";
import { homeOf } from "./home.js";
import { got, operation, Refusal, type Db } from "./kernel.js";

const product = z.string().regex(/^[a-z_]{2,40}$/);
const items = z.array(z.string().max(60)).max(20);
const amount = z.number().positive().max(1e12);

const ask = z.object({
  amount,
  purpose: z.string().max(4000),
  preferredTermMonths: z.number().int().min(0).max(1200),
  maxRate: z.number().min(0).max(100).nullish(),
  decisionDeadline: z.string().max(40).refine((s) => !Number.isNaN(Date.parse(s)), "must be a date").nullish(),
  /** Banks that bid with their name get these items about me. */
  namedBidderConsent: z.boolean().default(false),
  namedBidderFields: items.optional(),
  /** Every bank sees these items from the start. */
  shareOnPosting: items.optional(),
  /** Banks that must not see this request. Not said: those on my own list (/bank-choices). */
  excludedBanks: z.array(z.uuid()).max(100).optional(),
});

const setSharing = async (db: Db, requestId: string, consent: boolean, fields?: string[]) =>
  got(await db.rpc("set_named_bidder_consent", {
    p_request_id: requestId, p_consent: consent, ...(consent && fields && { p_fields: fields }),
  }));

export const requests = [
  operation({
    method: "GET", path: "/request-draft",
    run: async ({ db }) => got(await db.from("request_draft").select("payload, updated_at").maybeSingle()),
  }),
  operation({
    method: "PATCH", path: "/request-draft",
    input: z.object({ payload: z.record(z.string().max(60), z.unknown()) }),
    run: async ({ db, me, input }) => {
      got(await db.from("request_draft").upsert({ client_id: me, payload: input.payload }, { onConflict: "client_id" }));
    },
  }),
  operation({
    method: "DELETE", path: "/request-draft",
    run: async ({ db, me }) => { got(await db.from("request_draft").delete().eq("client_id", me)); },
  }),

  operation({
    method: "GET", path: "/requests",
    run: async ({ db, me }) => got(await db.from("requests").select("id, product_type, amount, currency, status, created_at")
      .eq("client_id", me).order("created_at", { ascending: false }).limit(20)),
  }),
  operation({
    method: "POST", path: "/requests",
    input: ask.extend({
      productType: product,
      /** Not said: the currency of the client's home market. */
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      /** Someone else has to agree first: no bank hears of it until they do. */
      joint: z.boolean().default(false),
      /** Where the product is wanted. Not said: the client's own country (the database decides, and refuses one that isn't open). */
      country: z.string().regex(/^[A-Z]{2}$/).optional(),
      /** The one of Ficium's offers it began from: only for our own count, no bank hears of it. */
      postId: z.uuid().optional(),
      productAnswers: z.record(z.string().max(80), z.string().max(2000)).refine((a) => Object.keys(a).length <= 80, "too many answers").default({}),
    }),
    run: async ({ db, me, device, ip, input }) => {
      const home = await homeOf(db), currency = input.currency ?? home.currency;
      const { id } = got(await db.from("requests").insert({
        client_id: me,
        product_type: input.productType,
        amount: input.amount,
        ...(input.country && { country: input.country }),
        ...(input.postId && { post_id: input.postId }),
        currency, // the database refuses one this product is not offered in, and sets the rate
        purpose: input.purpose,
        preferred_term_months: input.preferredTermMonths,
        max_rate: input.maxRate ?? null,
        decision_deadline: input.decisionDeadline ?? null,
        anonymized_brief: briefFor({ ...input, currency }, home),
        product_answers: input.productAnswers,
        named_bidder_consent: input.namedBidderConsent,
        // The database keeps only the items Ficium allows, and notes the time.
        ...(input.namedBidderConsent && { named_bidder_fields: input.namedBidderFields }),
        ...(input.shareOnPosting?.length && { shared_on_posting: input.shareOnPosting }),
        ...(input.excludedBanks && { excluded_institutions: input.excludedBanks }),
        status: input.joint ? "awaiting_consent" : "open",
      }).select("id").single());
      await writeDown({ db, me, device, ip }, {
        event: "request_created", resource: { type: "requests", id }, after: { amount: input.amount, currency, productType: input.productType },
      });
      return { id };
    },
  }),
  operation({
    method: "POST", path: "/requests/portfolio",
    input: ask.extend({
      allocationMode: z.enum(["client_specified", "institution_decides"]),
      allocations: z.array(z.object({ productType: product, amount: amount.nullable() })).min(2, "needs at least 2 products").max(20),
    }),
    run: async ({ db, me, device, ip, input }) => {
      const id: string = got(await db.rpc("create_multi_product_request", {
        p_amount: input.amount,
        p_purpose: input.purpose,
        p_anonymized_brief: portfolioBriefFor(input, await homeOf(db)),
        p_preferred_term_months: input.preferredTermMonths,
        p_max_rate: input.maxRate ?? null,
        p_decision_deadline: input.decisionDeadline ?? null,
        p_allocation_mode: input.allocationMode,
        p_allocations: input.allocations.map((a, i) => ({ product_type: a.productType, amount: a.amount, sort_order: i })),
        ...(input.excludedBanks && { p_excluded_institutions: input.excludedBanks }),
      }));
      // The request stands even when one of these fails: it then simply stays anonymous.
      try {
        if (input.shareOnPosting?.length) got(await db.rpc("share_details_on_request", { p_request_id: id, p_fields: input.shareOnPosting }));
        if (input.namedBidderConsent) await setSharing(db, id, true, input.namedBidderFields);
      } catch (e) {
        console.error(JSON.stringify({ level: "error", msg: "sharing_not_set", requestId: id, error: (e as Error).name }));
      }
      await writeDown({ db, me, device, ip }, {
        event: "request_created", resource: { type: "requests", id }, after: { amount: input.amount, productType: "mixed_portfolio" },
      });
      return { id };
    },
  }),
  operation({
    method: "GET", path: "/requests/:id",
    run: async ({ db, params }) => {
      const request = got(await db.from("requests").select([
        "id", "product_type", "country", "amount", "currency", "home_rate", "purpose", "preferred_term_months", "max_rate", "decision_deadline", "anonymized_brief",
        "status", "created_at", "named_bidder_consent", "shared_on_posting",
      ].join(", ")).eq("id", params.id).maybeSingle());
      if (!request) throw new Refusal(404, "NOT_FOUND", "We couldn't find this request.");
      const allocations = request.product_type === "mixed_portfolio"
        ? got(await db.from("request_allocations").select("product_type, amount").eq("request_id", params.id).order("sort_order"))
        : null;
      // Accepted, or refused by the bank it was accepted from: where that stands.
      const acceptance = got(await db.rpc("my_acceptance", { p_request_id: params.id }));
      const banks = got(await db.rpc("request_banks", { p_request_id: params.id }));
      return { ...request, allocations, acceptance, banks };
    },
  }),
  // Which banks see my requests: the ones there are, and those on my list. With a product: those that could offer it.
  operation({
    method: "GET", path: "/bank-choices",
    input: z.object({ product: product.optional() }),
    run: async ({ db, input }) => got(await db.rpc("bank_choices", { p_product: input.product ?? null })),
  }),
  operation({
    method: "PATCH", path: "/bank-choices",
    input: z.object({ leftOut: z.array(z.uuid()).max(100) }),
    run: async ({ db, input }) => got(await db.rpc("save_my_bank_exclusions", { p_institutions: input.leftOut })),
  }),
  // Let a bank I left out see this request after all. There is no way back: it has seen it.
  operation({
    method: "POST", path: "/requests/:id/banks/:bank",
    run: async ({ db, params }) => got(await db.rpc("let_bank_see_request", { p_request_id: params.id, p_institution: params.bank })),
  }),
  // After accepting: I changed my mind, I didn't sign, did the money arrive?
  operation({
    method: "POST", path: "/requests/:id/after-accept",
    input: z.object({
      outcome: z.enum(["withdrawn", "not_signed", "money_arrived", "money_not_yet", "money_different"]),
      amount: amount.optional(),
    }),
    run: async ({ db, params, input }) => {
      got(await db.rpc("after_accept", { p_request_id: params.id, p_outcome: input.outcome, p_amount: input.amount ?? null }));
    },
  }),
  operation({
    method: "PATCH", path: "/requests/:id/sharing",
    input: z.object({ consent: z.boolean(), fields: items.optional() }),
    run: ({ db, params, input }) => setSharing(db, params.id, input.consent, input.fields),
  }),
  operation({
    method: "POST", path: "/requests/:id/cancel",
    run: async ({ db, params }) => got(await db.rpc("cancel_request", { p_request_id: params.id })),
  }),

  operation({
    method: "GET", path: "/requests/:id/messages/:bank",
    run: async ({ db, params }) => got(await db.from("request_messages")
      .select("id, sender_type, body, template_code, created_at")
      .eq("request_id", params.id).eq("institution_id", params.bank).order("created_at", { ascending: true })),
  }),
  // The alert for this conversation is done with once the borrower has it on screen.
  operation({
    method: "POST", path: "/requests/:id/messages/:bank/read",
    run: async ({ db, params }) => {
      got(await db.from("notifications").update({ read_at: new Date().toISOString() })
        .eq("kind", "chat_message").is("read_at", null)
        .eq("metadata->>request_id", params.id).eq("metadata->>institution_id", params.bank));
    },
  }),
];
