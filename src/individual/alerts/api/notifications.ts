import { api, type Answer } from "@/shared/lib/api";

/* ---------- Types ---------- */

export type NotificationKind =
  | "kyc_verified"
  | "kyc_rejected"
  | "request_created"
  | "request_expiring"
  | "request_rejected"
  | "request_declined_by_provider" // one bank declined to make an offer; the request stays open
  | "bid_received"
  | "bid_accepted"
  | "bid_expired"
  | "bank_answer" // the bank said yes or no to the offer you accepted
  | "bank_answer_late"
  | "money_question"
  | "help_reply" // Ficium answered something you asked, or unlocked a document
  | "chat_message" // one per conversation with a provider, counting up while unread
  | "system";

export type AppNotification = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

/* ---------- Read ---------- */

type Row = {
  id: string; kind: NotificationKind; title: string; body: string | null; link: string | null;
  read_at: string | null; created_at: string;
};

/** The signed-in user's notifications, newest first. */
export async function getMyNotifications(limit = 50): Promise<AppNotification[]> {
  const { data } = await api.get<Row[]>(`/notifications?limit=${limit}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    readAt: row.read_at,
    createdAt: row.created_at,
  }));
}

/* ---------- Mark read, clear ---------- */

/** Throws when it didn't work, so react-query rolls back what the screen already shows. */
async function done(answer: Promise<Answer<null>>): Promise<void> {
  const { error } = await answer;
  if (error) throw new Error(error.message);
}

export const markAllRead = () => done(api.post("/notifications/read"));
export const markOneRead = (id: string) => done(api.post(`/notifications/${id}/read`));
export const clearAllNotifications = () => done(api.delete("/notifications"));

/* ---------- Helpers ---------- */

export function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const seconds = Math.floor((now - then) / 1000);

  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 4) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}