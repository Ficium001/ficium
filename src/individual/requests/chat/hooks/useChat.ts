import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getChatOverview, getMessages, markThreadRead, sendMessage,
  type ChatMessage, type ChatThread, type NewMessage,
} from "../api/chat";

// Under ["requests", id], so accepting an offer refreshes the conversations too.
const overviewKey = (requestId: string) => ["requests", requestId, "chat"] as const;
const messagesKey = (requestId: string, institutionId: string) => ["requests", requestId, "chat", institutionId] as const;

const every = (ms: number) => () => (document.visibilityState === "visible" ? ms : 5 * 60_000);

/** The request's conversations. Also what the page says about anonymity and unread messages. */
export function useChatOverview(requestId: string) {
  return useQuery({
    queryKey: overviewKey(requestId),
    queryFn: () => getChatOverview(requestId),
    enabled: !!requestId,
    staleTime: 15_000,
    refetchInterval: every(30_000),
    refetchOnWindowFocus: "always",
  });
}

/** An open conversation. A new message shows within seconds, and refreshes the list of conversations. */
export function useMessages(requestId: string, institutionId: string) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: messagesKey(requestId, institutionId),
    queryFn: async () => {
      const before = queryClient.getQueryData<ChatMessage[]>(messagesKey(requestId, institutionId));
      const messages = await getMessages(requestId, institutionId);
      if (before && messages.length > before.length) {
        void queryClient.invalidateQueries({ queryKey: overviewKey(requestId), exact: true });
      }
      return messages;
    },
    staleTime: 0,
    refetchInterval: every(5_000),
    refetchOnWindowFocus: "always",
  });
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
