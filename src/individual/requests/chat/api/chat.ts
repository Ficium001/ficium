/**
 * Chat with a provider about a request: one conversation per provider.
 *
 * Which conversations there are, who has the client's details and which questions fit the product
 * come from our server. The messages are read from the database under the client's own session.
 * Who can be written to, and set questions until an offer is accepted, are decided there too; the
 * screens only follow.
 */
import { apiFetch } from "@/shared/lib/apiClient";
import { supabase } from "@/shared/lib/supabase";

export interface ChatMessage {
  id: string;
  sender_type: "institution" | "client";
  body: string;
  template_code: string | null;
  created_at: string;
}

export interface ChatThread {
  institution_id: string;
  name: string;
  /** The provider shows its name only once the client accepts. */
  anonymous: boolean;
  rate: number | null;
  /** This provider has the client's name, contact details and ID number. */
  knows_client: boolean;
  state: "won" | "open" | "closed";
  closed_reason: "other_accepted" | "offer_ended" | null;
  unread: number;
}

export interface ChatOverview {
  /** At least one provider has the client's details, so the request is no longer anonymous. */
  identity_shared: boolean;
  /** The request was posted with the client's name on it. */
  name_shared: boolean;
  threads: ChatThread[];
  questions: { code: string; label: string }[];
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: string } | null;
  if (!res.ok || !json?.ok) throw new Error(json?.error ?? "Something went wrong. Try again.");
  return json.data as T;
}

export const getChatOverview = (requestId: string) =>
  call<ChatOverview>(`/api/request-actions?action=chat-threads&requestId=${encodeURIComponent(requestId)}`);

export type NewMessage = { templateCode: string } | { body: string };

export const sendMessage = (requestId: string, institutionId: string, message: NewMessage) =>
  call<ChatMessage>("/api/request-actions", {
    method: "POST",
    body: JSON.stringify({ action: "chat-send", requestId, institutionId, ...message }),
  });

export async function getMessages(requestId: string, institutionId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("request_messages")
    .select("id, sender_type, body, template_code, created_at")
    .eq("request_id", requestId)
    .eq("institution_id", institutionId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data as ChatMessage[];
}

/** The alert for this conversation is done with once the client has it on screen. */
export async function markThreadRead(requestId: string, institutionId: string): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("kind", "chat_message")
    .is("read_at", null)
    .eq("metadata->>request_id", requestId)
    .eq("metadata->>institution_id", institutionId);
  if (error) throw error;
}
