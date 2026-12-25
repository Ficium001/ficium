/**
 * @module advisor/api/history
 * @description
 *   Persistence for Fixie's conversation, through our API.
 *
 * @owner Ficium Engineering
 */

import { api } from "@/shared/lib/api";

export type StoredMessage = {
  id:        string;
  role:      "user" | "assistant";
  content:   string;
  createdAt: string;
};

type Row = { id: string; role: StoredMessage["role"]; content: string; created_at: string };

/** Most recent `limit` messages, returned oldest → newest. Never throws. */
export async function loadHistory(limit = 50): Promise<StoredMessage[]> {
  const { data } = await api.get<Row[]>(`/advisor/messages?limit=${limit}`);
  return (data ?? []).map((r) => ({ id: r.id, role: r.role, content: r.content, createdAt: r.created_at })).reverse();
}

const MOST = 8000; // characters kept of each message

/** Appends one exchange. Best-effort: a failed save must never break the conversation. */
export async function saveExchange(userText: string, assistantText: string, userSentAt: number): Promise<void> {
  if (!userText.trim() || !assistantText.trim()) return;
  await api.post("/advisor/messages", { question: userText.slice(0, MOST), answer: assistantText.slice(0, MOST), askedAt: userSentAt });
}

/** Deletes the signed-in user's entire Fixie history. */
export async function clearHistory(): Promise<boolean> {
  return !(await api.delete("/advisor/messages")).error;
}
