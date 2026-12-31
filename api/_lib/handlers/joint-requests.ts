/**
 * Joint requests: inviting a co-applicant, answering an invitation, and the couple it makes.
 * Routed by api/request-actions.ts. The rules are in the database (…_request_invitation functions); it answers
 * with a code, and SAID turns each code into a sentence. A caller never sees a database message.
 */
import { z } from "zod";
import { Response } from "../response.js";
import { getServiceDb } from "../db.js";
import { setting } from "../appSettings.js";
import { generateToken, hashToken, sendInvitationEmail } from "./joint-invitation.js";

type Res = any;
// The generated types don't know these tables yet.
const db = () => getServiceDb() as any;

/** Emails one client may have us send in a day. A couple needs one or two. */
const INVITATIONS_A_DAY = 10;

const SAID: Record<string, [status: number, sentence: string]> = {
  cannot_invite_self:     [422, "That's your own email address. Enter your partner's."],
  invitation_not_found:   [404, "We couldn't find this invitation."],
  invitation_not_pending: [409, "This invitation has already been answered or withdrawn."],
  invitation_expired:     [410, "This invitation has expired. Ask for a new one."],
  kyc_required:           [403, "Verify your identity first, then accept the invitation."],
  agreement_required:     [422, "Read what is shared and agree to it first. If you can't see it, open the link from your email in a browser."],
  income_required:        [403, "Tell us what you earn first, then accept the invitation."],
  request_closed:         [409, "This request is closed, so nobody can join it."],
  too_many_people:        [409, "This request already has as many people as it can."],
  no_bank_left:           [409, "Between you, you left out every bank that offers this. Take one off your list under Profile, then accept."],
  request_not_found:      [404, "We couldn't find this request."],
  request_not_waiting:    [409, "This request isn't waiting for anyone any more."],
  offer_accepted:         [409, "An offer was accepted, so you can't leave here any more. Tell the bank if you changed your mind."],
  not_authorized:         [403, "Only the person who sent this invitation can withdraw it."],
};

/** The database refused, or failed. */
function refuse(res: Res, doing: string, error: { message?: string }): void {
  const code = Object.keys(SAID).find((c) => error.message?.includes(c));
  if (code) return Response.error(res, SAID[code][1], SAID[code][0], code.toUpperCase());
  return failed(res, doing, error);
}
function failed(res: Res, doing: string, error: { message?: string }): void {
  console.error(`[joint-requests] ${doing}:`, error.message);
  return Response.error(res, "Something went wrong. Please try again.", 500, "DB_ERROR");
}

/** What an invitation is about. Public: the link's token is the only key, and the invitee may have no account yet. */
export async function invitationPreview(req: { query?: Record<string, unknown> }, res: Res): Promise<void> {
  const token = req.query?.token;
  if (typeof token !== "string" || !token) return Response.error(res, "Missing token", 400, "INVALID_QUERY");

  const { data: invitation, error } = await db()
    .from("request_invitation")
    .select("id, request_id, status, expires_at, proposed_role, inviter_client_id")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (error) return failed(res, "preview", error);
  if (!invitation) return Response.error(res, SAID.invitation_not_found[1], 404, "NOT_FOUND");

  const [{ data: request, error: e1 }, { data: inviter, error: e2 }] = await Promise.all([
    db().from("requests").select("product_type, amount, currency, purpose, preferred_term_months").eq("id", invitation.request_id).single(),
    db().from("clients").select("first_name, full_name").eq("id", invitation.inviter_client_id).single(),
  ]);
  if (e1 || e2) return failed(res, "preview: who and what", e1 ?? e2);

  return Response.ok(res, {
    status: invitation.status,
    expiresAt: invitation.expires_at,
    proposedRole: invitation.proposed_role,
    inviterFirstName: inviter?.first_name ?? (inviter?.full_name ?? "Your partner").split(" ")[0],
    request: request
      ? { productType: request.product_type, amount: request.amount, currency: request.currency, purpose: request.purpose, termMonths: request.preferred_term_months }
      : null,
  });
}

const Invitation = z.object({
  requestId: z.uuid(),
  invitedEmail: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  invitedPhone: z.string().max(30).nullish(),
  proposedRole: z.enum(["co_applicant", "guarantor"]).default("co_applicant"),
  proposedLiability: z.enum(["joint_and_several", "several", "guarantor"]).nullish(),
  proposedOwnershipBps: z.number().int().min(0).max(10_000).nullish(),
});

export async function invitationCreate(body: unknown, userId: string, res: Res, requestOrigin: string | null = null): Promise<void> {
  const input = Invitation.safeParse(body);
  if (!input.success) {
    const email = input.error.issues.some((i) => i.path[0] === "invitedEmail");
    return Response.error(res, email ? "Enter a valid email address for your partner." : "Something is missing from this invitation.", 400, "INVALID_BODY");
  }
  const { requestId, invitedEmail, invitedPhone, proposedRole, proposedLiability, proposedOwnershipBps } = input.data;

  const { data: request, error } = await db()
    .from("requests").select("id, client_id, product_type, amount, currency, status").eq("id", requestId).maybeSingle();
  if (error) return failed(res, "create: request", error);
  // Someone else's request reads as not there: its existence is not ours to confirm.
  if (!request || request.client_id !== userId) return Response.error(res, "We couldn't find this request.", 404, "NOT_FOUND");
  if (request.status !== "open" && request.status !== "awaiting_consent") {
    return Response.error(res, "This request is closed, so nobody can join it.", 409, "REQUEST_CLOSED");
  }

  const dayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const { count, error: countError } = await db().from("request_invitation")
    .select("id", { count: "exact", head: true }).eq("inviter_client_id", userId).gte("created_at", dayAgo);
  if (countError) return failed(res, "create: count", countError);
  if ((count ?? 0) >= INVITATIONS_A_DAY) {
    return Response.error(res, "You've sent several invitations today. Try again tomorrow.", 429, "TOO_MANY_INVITATIONS");
  }

  const { data: inviter, error: nameless } = await db().from("clients").select("full_name").eq("id", userId).single();
  if (nameless) return failed(res, "create: inviter", nameless);
  const rawToken = generateToken();
  const ttlDays = await setting("app.invitation_ttl_days");
  const { data: invitationId, error: refused } = await db().rpc("create_request_invitation", {
    p_request_id: requestId,
    p_inviter_client_id: userId,
    p_invited_email: invitedEmail,
    p_token_hash: hashToken(rawToken),
    p_invited_phone: invitedPhone ?? null,
    p_channel: "email",
    p_proposed_role: proposedRole,
    p_proposed_liability: proposedLiability ?? null,
    p_proposed_ownership_bps: proposedOwnershipBps ?? null,
    p_ttl_days: ttlDays,
  });
  if (refused) return refuse(res, "create", refused);

  const sent = await sendInvitationEmail({
    toEmail: invitedEmail,
    inviterName: inviter?.full_name ?? "Your partner",
    productType: request.product_type,
    amount: Number(request.amount),
    currency: request.currency,
    rawToken,
    ttlDays,
    requestOrigin,
  });
  // Only the email holds the link. Asking again withdraws this invitation and makes a new one.
  if (!sent) return Response.error(res, "The email to your partner didn't go out. Try again in a few minutes.", 502, "EMAIL_NOT_SENT");
  return Response.ok(res, { invitationId }, 201);
}

export async function invitationRespond(body: Record<string, unknown>, userId: string, res: Res): Promise<void> {
  const { token, respondAction } = body;
  if (typeof token !== "string" || !token || (respondAction !== "accept" && respondAction !== "decline")) {
    return Response.error(res, "Missing token or invalid respondAction", 400, "INVALID_BODY");
  }
  const p_token_hash = hashToken(token);

  if (respondAction === "decline") {
    const { error } = await db().rpc("decline_request_invitation", { p_token_hash });
    return error ? refuse(res, "decline", error) : Response.ok(res, { status: "declined" });
  }
  const { data: participantId, error } = await db().rpc("accept_request_invitation", {
    p_token_hash, p_client_id: userId, p_terms: typeof body.terms === "string" ? body.terms.slice(0, 40) : null,
  });
  return error ? refuse(res, "accept", error) : Response.ok(res, { status: "accepted", participantId });
}

export async function invitationRevoke(body: Record<string, unknown>, userId: string, res: Res): Promise<void> {
  const id = z.uuid().safeParse(body.invitationId);
  if (!id.success) return Response.error(res, "Missing invitationId", 400, "INVALID_BODY");
  const { error } = await db().rpc("revoke_request_invitation", { p_invitation_id: id.data, p_inviter_client_id: userId });
  return error ? refuse(res, "revoke", error) : Response.ok(res, { status: "revoked" });
}

/** Who the caller's request waits for, or who is on it. */
export async function jointState(requestId: unknown, userId: string, res: Res): Promise<void> {
  const id = z.uuid().safeParse(requestId);
  if (!id.success) return Response.error(res, "Missing requestId", 400, "INVALID_QUERY");
  const { data: request, error } = await db().from("requests").select("client_id").eq("id", id.data).maybeSingle();
  if (error) return failed(res, "state: request", error);
  if (!request || request.client_id !== userId) return refuse(res, "state", { message: "request_not_found" });
  const [{ data: invitations, error: e1 }, { data: people, error: e2 }] = await Promise.all([
    db().from("request_invitation").select("invited_email, status, expires_at").eq("request_id", id.data).order("created_at", { ascending: false }).limit(1),
    db().from("request_participant").select("role, clients(full_name)").eq("request_id", id.data).eq("consent_state", "consented").eq("is_initiator", false),
  ]);
  if (e1 || e2) return failed(res, "state", e1 ?? e2);
  const last = invitations?.[0];
  return Response.ok(res, {
    invitation: last ? { email: last.invited_email, status: last.status, expiresAt: last.expires_at } : null,
    people: (people ?? []).map((p: { role: string; clients: { full_name: string | null } | null }) => ({ role: p.role, name: p.clients?.full_name ?? "Your partner" })),
  });
}

/** Post without the partner, or, as the partner, leave. */
export async function jointStep(step: "go_ahead_alone" | "leave_joint_request", body: Record<string, unknown>, userId: string, res: Res): Promise<void> {
  const id = z.uuid().safeParse(body.requestId);
  if (!id.success) return Response.error(res, "Missing requestId", 400, "INVALID_BODY");
  const { error } = await db().rpc(step, { p_request_id: id.data, p_client_id: userId });
  return error ? refuse(res, step, error) : Response.ok(res, { status: "done" });
}

/** The caller's couple. Either partner gets the same answer: the row is found by client_a_id or client_b_id. */
export async function getCouple(userId: string, res: Res): Promise<void> {
  const { data: couple, error } = await db()
    .from("couple_link")
    .select("id, client_a_id, client_b_id, status, verified_at, created_at")
    .or(`client_a_id.eq.${userId},client_b_id.eq.${userId}`)
    .neq("status", "dissolved")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return failed(res, "couple", error); // never "no couple yet" because we couldn't look

  if (!couple) {
    const { data: me, error: e1 } = await db().from("clients").select("email").eq("id", userId).single();
    if (e1) return failed(res, "couple: me", e1);
    const pending = (columns: string) => db().from("request_invitation").select(columns).eq("status", "pending");
    const [{ data: sent, error: e2 }, { data: received, error: e3 }] = await Promise.all([
      pending("id, request_id, invited_email, status, expires_at").eq("inviter_client_id", userId),
      me?.email
        ? pending("id, request_id, inviter_client_id, status, expires_at").eq("invited_email", me.email.toLowerCase())
        : { data: [], error: null },
    ]);
    if (e2 || e3) return failed(res, "couple: invitations", e2 ?? e3);
    return Response.ok(res, { couple: null, pendingInvitationsSent: sent ?? [], pendingInvitationsReceived: received ?? [] });
  }

  const partnerId = couple.client_a_id === userId ? couple.client_b_id : couple.client_a_id;
  const [{ data: partner, error: e1 }, { data: relDoc, error: e2 }, { data: participantRows, error: e3 }] = await Promise.all([
    db().from("clients").select("id, full_name, first_name").eq("id", partnerId).single(),
    db().from("couple_relationship_document").select("verification_status, reject_reason, created_at")
      .eq("couple_link_id", couple.id).maybeSingle(),
    db().from("request_participant").select("request_id").eq("consent_state", "consented").in("client_id", [couple.client_a_id, couple.client_b_id]),
  ]);
  if (e1 || e2 || e3) return failed(res, "couple: partner", e1 ?? e2 ?? e3);

  const partners = new Map<string, number>();
  for (const row of participantRows ?? []) partners.set(row.request_id, (partners.get(row.request_id) ?? 0) + 1);
  const shared = [...partners.entries()].filter(([, n]) => n === 2).map(([id]) => id);
  const { data: jointRequests, error: e4 } = shared.length
    ? await db().from("requests").select("id, client_id, product_type, amount, currency, status, created_at").in("id", shared).order("created_at", { ascending: false })
    : { data: [], error: null };
  if (e4) return failed(res, "couple: requests", e4);

  return Response.ok(res, {
    couple: {
      id: couple.id,
      status: couple.status,
      verifiedAt: couple.verified_at,
      partner: partner ? { id: partner.id, name: partner.full_name ?? partner.first_name ?? "Partner" } : null,
      relationshipDocument: relDoc ?? null,
    },
    jointRequests: (jointRequests ?? []).map(({ client_id, ...r }: { client_id: string }) => ({ ...r, mine: client_id === userId })),
  });
}
