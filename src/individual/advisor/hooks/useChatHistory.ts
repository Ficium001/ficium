/**
 * @module advisor/hooks/useChatHistory
 * @description The list of saved chats, and deleting one.
 * @owner Ficium Engineering
 */

import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { deleteChat, listChats, PAGE } from '../api/chats'
import type { ChatSummary } from '../types'

export const chatKeys = {
  list: ['advisor', 'chats'] as const,
  one:  (id?: string) => ['advisor', 'chat', id] as const,
}

export function useChatHistory() {
  const query = useInfiniteQuery({
    queryKey: chatKeys.list,
    queryFn: ({ pageParam }) => listChats(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)?.lastAt : undefined),
  })
  return { query, chats: query.data?.pages.flat() ?? [] }
}

export function useDeleteChat() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: deleteChat,
    onSuccess: (_, id) => {
      client.removeQueries({ queryKey: chatKeys.one(id) })
      client.setQueryData<InfiniteData<ChatSummary[], string | undefined>>(chatKeys.list, (d) =>
        d && { ...d, pages: d.pages.map((p) => p.filter((c) => c.id !== id)) })
    },
  })
}
