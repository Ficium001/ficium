/**
 * @module advisor/api/chats
 * @description Saved chats with Fixie, through our API (api/_v1/advisor.ts).
 *
 * @owner Ficium Engineering
 */

import { api, need } from "@/shared/lib/api";
import type { ChatMessage, ChatSummary } from "../types";

/** How many the history asks for at a time. */
export const PAGE = 50;

/** The chats, newest first: the first ones, or those older than `before` (the lastAt of the last one shown). */
export async function listChats(before?: string): Promise<ChatSummary[]> {
  const older = before ? `&before=${encodeURIComponent(before)}` : "";
  return need(await api.get<{ id: string; title: string; last_at: string }[]>(`/advisor/chats?limit=${PAGE}${older}`))
    .map((c) => ({ id: c.id, title: c.title, lastAt: c.last_at }));
}

/** What was said in one, in order. */
export async function loadChat(id: string): Promise<ChatMessage[]> {
  return need(await api.get<{ id: string; role: "user" | "assistant"; content: string; created_at: string }[]>(`/advisor/chats/${id}`))
    .map((m) => ({ id: m.id, role: m.role === "assistant" ? "ai" : "user", text: m.content, at: Date.parse(m.created_at) }));
}

/** Deletes a chat for good, with everything said in it. */
export async function deleteChat(id: string): Promise<void> {
  need(await api.delete(`/advisor/chats/${id}`));
}

const MOST = 8000; // characters kept of each message

/** Saves a question and its answer. The first one starts the chat. Best effort: a failed save never breaks the conversation. */
export async function saveExchange(chatId: string, question: string, answer: string, askedAt: number): Promise<void> {
  await api.post("/advisor/messages", { chatId, question: question.slice(0, MOST), answer: answer.slice(0, MOST), askedAt });
}
