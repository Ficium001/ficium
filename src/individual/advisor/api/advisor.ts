import { apiFetch, ApiAuthError } from "@/shared/lib/apiClient";

export type WireMessage = { role: "user" | "assistant"; content: string };

const SORRY = "Something went wrong. Please try again.";

/**
 * Asks Fixie. The server adds the client's financial profile itself, from who is signed in.
 * Never throws: without an answer it says why, in words for the client.
 */
export async function askAdvisor(messages: WireMessage[]): Promise<{ reply: string } | { why: string }> {
  try {
    const res = await apiFetch("/api/chat", { method: "POST", body: JSON.stringify({ messages }) });
    const said = (await res.json().catch(() => null)) as { reply?: string; error?: string } | null;
    return res.ok && said?.reply ? { reply: said.reply } : { why: said?.error ?? SORRY };
  } catch (e) {
    if (e instanceof ApiAuthError) return { why: e.code === "UNAUTHORIZED" ? SORRY : e.message };
    return { why: "We couldn't reach Ficium. Check your connection and try again." };
  }
}
