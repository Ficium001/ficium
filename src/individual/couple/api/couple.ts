import { api, need, type Answer } from "@/shared/lib/api";

/* ---------- Types ---------- */

export type InvitationPreview = {
  status: "pending" | "accepted" | "declined" | "expired" | "revoked";
  expiresAt: string;
  proposedRole: string;
  inviterFirstName: string;
  request: { productType: string; amount: number; currency?: string; purpose: string | null; termMonths?: number } | null;
};

export type CoupleData = {
  couple: {
    id: string;
    status: "pending_verification" | "verified" | "dissolved";
    verifiedAt: string | null;
    partner: { id: string; name: string } | null;
    relationshipDocument: {
      verification_status: "pending_ocr" | "verified" | "rejected";
      reject_reason: string | null;
      created_at: string;
    } | null;
  } | null;
  pendingInvitationsSent?: Array<{ id: string; request_id: string; invited_email: string; status: string; expires_at: string }>;
  pendingInvitationsReceived?: Array<{ id: string; request_id: string; inviter_client_id: string; status: string; expires_at: string }>;
  jointRequests?: Array<{ id: string; /** I asked; otherwise I joined. */ mine: boolean; currency?: string; product_type: string; amount: number; status: string; created_at: string }>;
};

type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

const result = <T>({ data, error }: Answer<T>): ApiResult<T> =>
  error ? { ok: false, error: error.message } : { ok: true, data: data as T };

/** A POST names its action in the body: the server ignores the address (api/request-actions.ts). */
const act = async <T>(action: string, input: object) =>
  result(await api.route<T>("POST", "/api/request-actions", { action, ...input }));

/** What an invitation is about. Works without signing in. */
export const previewInvitation = async (token: string) =>
  result(await api.route<InvitationPreview>("GET", `/api/request-actions?action=invitation-preview&token=${encodeURIComponent(token)}`));

export const createInvitation = (input: {
  requestId: string;
  invitedEmail: string;
  proposedRole?: "co_applicant" | "guarantor";
  proposedLiability?: "joint_and_several" | "several" | "guarantor";
  proposedOwnershipBps?: number;
}) => act<{ invitationId: string }>("invitation-create", input);

/** What the partner agrees to on the invitation page. New words there: a new version here. */
const JOINT_TERMS = "joint-1";
export const respondToInvitation = (token: string, respondAction: "accept" | "decline") =>
  act<{ status: string; participantId?: string }>("invitation-respond", { token, respondAction, ...(respondAction === "accept" && { terms: JOINT_TERMS }) });

export type JointState = {
  invitation: { email: string; status: InvitationPreview["status"]; expiresAt: string } | null;
  people: { role: string; name: string }[];
};
/** Who my request waits for, and who is on it. For react-query: throws when it can't be read. */
export const getJointState = async (requestId: string) =>
  need(await api.route<JointState>("GET", `/api/request-actions?action=joint&requestId=${encodeURIComponent(requestId)}`));
/** Send my request to the banks without waiting for my partner. */
export const goAheadAlone = (requestId: string) => act<{ status: string }>("joint-alone", { requestId });
/** Leave a request I joined. It closes: its offers were made to both of us. */
export const leaveJointRequest = (requestId: string) => act<{ status: string }>("joint-leave", { requestId });

/** The client's linked partner, and invitations still open. For react-query: throws when it can't be read. */
export const getCouple = async () => need(await api.route<CoupleData>("GET", "/api/request-actions?action=couple"));
