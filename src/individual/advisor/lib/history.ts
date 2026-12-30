/**
 * @module advisor/lib/history
 * @description The history by day, and what of a chat goes along with a question.
 * @owner Ficium Engineering
 */

import { locale } from '@/shared/settings/home'
import type { WireMessage } from '../api/advisor'
import type { ChatMessage, ChatSummary } from '../types'

const DAY = 86_400_000

function heading(lastAt: string, now: Date): string {
  const at = new Date(lastAt)
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((midnight(now) - midnight(at)) / DAY)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return 'Last 7 days'
  if (days < 30) return 'Last 30 days'
  return at.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
}

/** Chats, newest first, under the day or month they were last used. */
export function byDay(chats: ChatSummary[], now = new Date()): { heading: string; chats: ChatSummary[] }[] {
  const out: { heading: string; chats: ChatSummary[] }[] = []
  for (const chat of chats) {
    const h = heading(chat.lastAt, now)
    if (out.at(-1)?.heading === h) out.at(-1)!.chats.push(chat)
    else out.push({ heading: h, chats: [chat] })
  }
  return out
}

/** The server's own limits (api/chat.ts): it refuses more characters than this, and reads no more of one message. */
const MOST_MESSAGES = 20
const MOST_CHARACTERS = 20_000
const MOST_OF_ONE = 4_000

/** The end of the conversation, as much of it as the server takes. */
export function context(messages: ChatMessage[]): WireMessage[] {
  const out: WireMessage[] = []
  let left = MOST_CHARACTERS
  for (const m of messages.slice(-MOST_MESSAGES).reverse()) {
    const content = m.text.slice(0, MOST_OF_ONE)
    if ((left -= content.length) < 0) break
    out.unshift({ role: m.role === 'ai' ? 'assistant' : 'user', content })
  }
  return out
}
