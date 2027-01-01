/** Who the borrower is: role, profile, activity log, and what their phone app reports. */
import { z } from "zod";
import { writeDown } from "./audit.js";
import { got, operation } from "./kernel.js";

const PROFILE = [
  "user_id", "email", "full_name", "first_name", "kyc_status", "kyc_verified", "address_line_1", "city", "country",
  "employment_status", "monthly_income", "income_currency", "income_amount", "total_net_worth", "has_existing_loans", "is_pep",
  "enhanced_due_diligence_required", "health_score", "risk_score", "affordability_score",
  "proof_of_address_done", "financial_profile_done", "source_of_wealth_done", "completion_percent",
].join(", ");

const text = (max: number) => z.string().trim().max(max);

export const account = [
  operation({
    method: "GET", path: "/role",
    run: async ({ db }) => {
      const [role, home] = await Promise.all([db.rpc("get_my_role"), db.rpc("my_home")]);
      return { role: got(role), home: got(home) };
    },
  }),
  operation({
    method: "GET", path: "/profile",
    run: async ({ db }) => got(await db.from("client_profile_view").select(PROFILE).maybeSingle()),
  }),
  operation({
    method: "PATCH", path: "/profile",
    input: z.object({
      // A name comes whole: the full name shown everywhere is made from both halves.
      name: z.object({ first: text(100), last: text(100) }).optional(),
      country: text(80).optional(),
      addressLine1: text(200).optional(),
      city: text(100).optional(),
    }).strict().refine((p) => Object.keys(p).length > 0, "nothing to change"),
    run: async ({ db, me, input: { name, country, addressLine1, city } }) => {
      got(await db.from("clients").update({
        ...(name && { first_name: name.first, last_name: name.last, full_name: `${name.first} ${name.last}`.trim() }),
        ...(country !== undefined && { country }),
        ...(addressLine1 !== undefined && { address_line_1: addressLine1 }),
        ...(city !== undefined && { city }),
      }).eq("id", me));
    },
  }),
  // Unlocks a verified name and date of birth; the borrower is then no longer verified.
  operation({
    method: "POST", path: "/identity/reopen",
    run: async ({ db }) => got(await db.rpc("reopen_identity")),
  }),

  operation({
    method: "GET", path: "/activity",
    input: z.object({ limit: z.coerce.number().int().min(1).max(1000).default(50) }),
    run: async ({ db, input }) => got(await db.from("audit_events")
      .select("id, action_category, event_label, resource_type, outcome, outcome_note, created_at")
      .order("created_at", { ascending: false }).limit(input.limit)),
  }),
  operation({
    method: "POST", path: "/activity",
    input: z.discriminatedUnion("event", [
      z.object({ event: z.literal("login") }),
      z.object({ event: z.literal("login_failed"), note: text(300) }),
      z.object({ event: z.literal("kyc_submitted") }),
      z.object({ event: z.literal("bid_accepted"), bidId: z.uuid(), requestId: z.uuid() }),
    ]),
    run: async ({ db, me, device, ip, input }) => {
      const who = { db, me, device, ip };
      if (input.event === "bid_accepted") {
        await writeDown(who, { event: input.event, resource: { type: "bid_acceptances", id: input.bidId }, after: { requestId: input.requestId } });
      } else if (input.event === "kyc_submitted") {
        await writeDown(who, { event: input.event, resource: { type: "clients", id: me } });
      } else if (input.event === "login_failed") {
        await writeDown(who, { event: input.event, rejected: true, note: input.note });
      } else {
        await writeDown(who, { event: input.event });
      }
    },
  }),

  // From the phone app: which version it is, and errors it met. The database limits how often.
  operation({
    method: "POST", path: "/app/version",
    input: z.object({ platform: text(20), version: text(40), build: text(40) }),
    run: async ({ db, input }) => {
      got(await db.rpc("report_app_client", { p_platform: input.platform, p_version: input.version, p_build: input.build }));
    },
  }),
  operation({
    method: "POST", path: "/app/error",
    input: z.object({
      platform: text(20), version: text(40), kind: text(40), fingerprint: text(128),
      message: text(2000), location: text(500), route: text(500),
    }),
    run: async ({ db, input }) => {
      got(await db.rpc("report_app_error", {
        p_platform: input.platform, p_version: input.version, p_kind: input.kind, p_fingerprint: input.fingerprint,
        p_message: input.message, p_location: input.location, p_route: input.route,
      }));
    },
  }),
];
