/**
 * @module advisor/hooks/useAdvisorChat
 * @description
 *   Owns the advisor's conversational state so the page stays a thin
 *   orchestrator: message stream, the monthly message count, send + clear.
 *   An opening message says what Fixie can and cannot see. It is shown, never
 *   sent to the model: it is ours, not something Fixie worked out.
 *
 * @owner Ficium Engineering
 */

import { useCallback, useEffect, useState } from 'react'
import { askAdvisor, type ChatMessage as WireMessage } from '../api/advisor'
import { clearHistory, loadHistory, saveExchange } from '../api/history'
import { QUICK_CHIPS } from '../config/prompts'
import { useAppSettings } from '@/shared/settings/appSettings'
import type { ChatMessage } from '../types'

/**
 * Messages per calendar month per client: the admin setting
 * app.fia_free_messages (this is the fallback). Shown and counted on the
 * device only; the server's real cap is the daily limit.
 */
const FREE_LIMIT_DEFAULT = 3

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

const OPENING = 'opening'

/** What Fixie can and cannot see (api/chat.ts). Never a figure: she has not looked at anything yet. */
function opening(firstName: string): ChatMessage {
  return {
    id:   OPENING,
    role: 'ai',
    text:
      `Hello ${firstName}. I can see the financial profile you filled in, and rates offered on Ficium when ` +
      `there are enough of them. I can't see your bank accounts, cards or insurance.\n\n` +
      `I'm an AI and can be wrong. Check any figure with the provider before you act on it.`,
    chips: QUICK_CHIPS,
  }
}

/** Max recent messages sent to the model (server also caps at 20). */
const CONTEXT_WINDOW = 20

export interface UseAdvisorChat {
  messages:   ChatMessage[]
  thinking:   boolean
  used:       number
  remaining:  number
  exhausted:  boolean
  send:       (text: string) => void
  /** The saved conversation couldn't be read. */
  historyFailed: boolean
  reloadHistory: () => void
  /** Permanently deletes the saved conversation and starts over. */
  clear:      () => Promise<void>
}

export function useAdvisorChat(firstName: string, userId?: string): UseAdvisorChat {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [opening(firstName)])
  const [thinking, setThinking] = useState(false)
  const [used, setUsed]         = useState(readUsed)

  const freeLimit = useAppSettings()["app.fia_free_messages"] ?? FREE_LIMIT_DEFAULT
  const remaining = Math.max(0, freeLimit - used)
  const exhausted = used >= freeLimit

  // The name arrives with the profile, after the first render.
  useEffect(() => {
    setMessages((cur) => cur.map((m) => (m.id === OPENING ? opening(firstName) : m)))
  }, [firstName])

  // Restore the saved conversation once the signed-in user is known.
  const [historyFailed, setHistoryFailed] = useState(false)
  useEffect(() => {
    if (!userId || historyFailed) return
    let cancelled = false
    loadHistory().then((saved) => {
      if (cancelled || saved.length === 0) return
      const restored: ChatMessage[] = saved.map((m) => ({
        id:   m.id,
        role: m.role === 'assistant' ? 'ai' : 'user',
        text: m.content,
      }))
      // Anything sent while loading is already in `cur` after the opening.
      setMessages((cur) => [cur[0], ...restored, ...cur.slice(1)])
    }, () => { if (!cancelled) setHistoryFailed(true) })
    return () => { cancelled = true }
  }, [userId, historyFailed])
  const reloadHistory = useCallback(() => setHistoryFailed(false), [])

  const clear = useCallback(async () => {
    if (await clearHistory()) setMessages([opening(firstName)])
  }, [firstName])

  const send = useCallback((text: string) => {
    const trimmed = text.trim()
    if (!trimmed || thinking || exhausted) return

    const sentAt = Date.now()
    const userMsg: ChatMessage = { id: sentAt.toString(), role: 'user', text: trimmed }
    setMessages((prev) => [...prev, userMsg])
    setThinking(true)

    const history: WireMessage[] = [...messages.filter((m) => m.id !== OPENING), userMsg]
      .slice(-CONTEXT_WINDOW)
      .map((m) => ({
        role:    m.role === 'ai' ? 'assistant' : 'user',
        content: m.text ?? '',
      }))

    void (async () => {
      try {
        const reply = await askAdvisor(history, userId)
        setUsed(bumpUsed()) // only count on success — a network error shouldn't use one up
        void saveExchange(trimmed, reply, sentAt)
        setMessages((cur) => [...cur, { id: `${Date.now() + 1}`, role: 'ai', text: reply }])
      } catch {
        setMessages((cur) => [...cur, {
          id: `${Date.now() + 1}`, role: 'ai',
          text: `Sorry, I couldn't connect right now. Please try again in a moment.`,
        }])
      } finally {
        setThinking(false)
      }
    })()
  }, [thinking, exhausted, messages, userId])

  return { messages, thinking, used, remaining, exhausted, send, clear, historyFailed, reloadHistory }
}

