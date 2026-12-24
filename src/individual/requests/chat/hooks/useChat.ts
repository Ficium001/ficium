import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/shared/lib/supabase";
import {
  getChatOverview, getMessages, markThreadRead, sendMessage,
  type ChatMessage, type ChatThread, type NewMessage,
} from "../api/chat";

// Under ["requests", id], so accepting an offer refreshes the conversations too.
const overviewKey = (requestId: string) => ["requests", requestId, "chat"] as const;
const messagesKey = (requestId: string, institutionId: string) => ["requests", requestId, "chat", institutionId] as const;

// Live updates do the work (useChatLive); polling covers networks that block them.
const poll = () => (document.visibilityState === "visible" ? 30_000 : 5 * 60_000);

/** The request's conversations. Also what the page says about anonymity and unread messages. */
export function useChatOverview(requestId: string) {
  return useQuery({
    queryKey: overviewKey(requestId),
    queryFn: () => getChatOverview(requestId),
    enabled: !!requestId,
    staleTime: 15_000,
    refetchInterval: poll,
    refetchOnWindowFocus: "always",
  });
}

export function useMessages(requestId: string, institutionId: string) {
  return useQuery({
    queryKey: messagesKey(requestId, institutionId),
    queryFn: () => getMessages(requestId, institutionId),
    staleTime: 0,
    refetchInterval: poll,
    refetchOnWindowFocus: "always",
  });
}

/** Refresh the conversations as soon as a message is written. Mount once per request page. */
export function useChatLive(requestId: string) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!requestId) return;
    const channel = supabase
      .channel(`request-chat:${requestId}`)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "request_messages", filter: `request_id=eq.${requestId}` },
        () => { void queryClient.invalidateQueries({ queryKey: overviewKey(requestId) }); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [requestId, queryClient]);
}

export function useSendMessage(requestId: string, institutionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (message: NewMessage) => sendMessage(requestId, institutionId, message),
    networkMode: "always", // never kept back offline and sent later without the client knowing
    onSuccess: (sent) => {
      queryClient.setQueryData<ChatMessage[]>(messagesKey(requestId, institutionId),
        (old = []) => (old.some((m) => m.id === sent.id) ? old : [...old, sent]));
    },
  });
}

/** While a conversation is on screen, its messages count as read. */
export function useReadWhileOpen(requestId: string, thread: ChatThread, checkedAt: number) {
  const queryClient = useQueryClient();
  const { institution_id: institutionId, unread } = thread;
  useEffect(() => {
    if (unread === 0 || document.visibilityState !== "visible") return;
    markThreadRead(requestId, institutionId)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: overviewKey(requestId), exact: true });
        void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      })
      .catch(() => { /* still unread: tried again at the next refresh */ });
  }, [requestId, institutionId, unread, checkedAt, queryClient]);
}
