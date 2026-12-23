import { apiFetch } from "@/shared/lib/apiClient";
export type ChatMessage = { role: "user" | "assistant"; content: string };


/**
 * Profile-aware send: passes `userId` so the serverless function can load
 * the user's finances and ground Fixie's reply in real data. Throws on
 * failure so callers can decide whether to count the message against quota.
 */
export async function askAdvisor(messages: ChatMessage[], userId?: string): Promise<string> {
  const res = await apiFetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, userId }),
  });
  if (!res.ok) throw new Error(`Advisor error: ${res.status}`);
  const data = await res.json();
  return data.reply ?? "";
}