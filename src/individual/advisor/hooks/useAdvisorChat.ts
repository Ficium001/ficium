/**
 * @module advisor/hooks/useAdvisorChat
 * @description
 *   One chat with Fixie: what was said, asking the next question, and the monthly message count.
 *   A chat lives in the query cache under its id, so an answer lands in the chat it was asked in, also when
 *   another one is on screen by then.
 *
 * @owner Ficium Engineering
 */

import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAppSettings } from '@/shared/settings/appSettings'
import { askAdvisor } from '../api/advisor'
import { loadChat, saveExchange } from '../api/chats'
import { context } from '../lib/history'
import type { Chat } from '../types'
import { chatKeys } from './useChatHistory'

/**
 * Messages per calendar month per client: the admin setting app.fia_free_messages. Shown and counted on the
 * device only; the server's real cap is the daily limit.
 */
const usageKey = () => {
  const d = new Date()
  return `ficium_ai_msgs_${d.getFullYear()}_${d.getMonth()}`
}

function readUsed(): number {
  try { return parseInt(localStorage.getItem(usageKey()) ?? '0', 10) || 0 } catch { return 0 }
}
function bumpUsed(): number {
  const next = readUsed() + 1
  try { localStorage.setItem(usageKey(), String(next)) } catch { /* private mode */ }
  return next
}

/** @param chatId the chat on screen. None: a new one, which gets its id with the first question. */
export function useAdvisorChat(chatId?: string) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [used, setUsed] = useState(readUsed)
  const remaining = Math.max(0, useAppSettings()['app.fia_free_messages'] - used)

  const saved = useQuery({
    queryKey: chatKeys.one(chatId),
    queryFn: async (): Promise<Chat> => ({ messages: await loadChat(chatId!) }),
    enabled: !!chatId,
    staleTime: Infinity, // what is said here is added here, and may not be saved yet
  })
  const chat = chatId ? saved.data : undefined

  // From the first question until its address is on screen, a second tap would start a second chat.
  const starting = useRef(false)
  useEffect(() => { starting.current = false }, [chatId])

  /** Answers the last question of a chat. */
  const answer = async (id: string) => {
    const { messages } = client.getQueryData<Chat>(chatKeys.one(id))!
    const question = messages.at(-1)!
    // Nothing to change when the chat is gone: they signed out meanwhile, or deleted it.
    const change = (next: Chat) => client.setQueryData<Chat>(chatKeys.one(id), (now) => now && next)

    change({ messages, state: 'waiting' })
    const got = await askAdvisor(context(messages))
    if ('why' in got) { change({ messages, state: 'failed', why: got.why }); return }

    setUsed(bumpUsed()) // an answer uses one up, a failed question doesn't
    if (!change({ messages: [...messages, { id: crypto.randomUUID(), role: 'ai', text: got.reply, at: Date.now() }] })) return
    await saveExchange(id, question.text, got.reply, question.at)
    await client.invalidateQueries({ queryKey: chatKeys.list })
  }

  const send = (text: string) => {
    const question = text.trim()
    const now: Chat | undefined = chatId ? client.getQueryData(chatKeys.one(chatId)) : { messages: [] }
    if (!question || remaining === 0 || !now || now.state === 'waiting' || starting.current) return
    const id = chatId ?? crypto.randomUUID()
    client.setQueryData<Chat>(chatKeys.one(id), {
      messages: [...now.messages, { id: crypto.randomUUID(), role: 'user', text: question, at: Date.now() }],
    })
    if (!chatId) {
      starting.current = true
      void navigate(`/advisor/${id}`, { replace: true })
    }
    void answer(id)
  }

  return {
    chat,
    /** The saved chat being read, for a screen that has nothing to show yet. */
    saved,
    /** A question can be sent now. */
    ready: !chatId || (!!chat && chat.state !== 'waiting'),
    remaining,
    send,
    /** Asks the question that got no answer again. */
    retry: () => {
      if (chatId && remaining > 0 && client.getQueryData<Chat>(chatKeys.one(chatId))?.state === 'failed') void answer(chatId)
    },
  }
}
