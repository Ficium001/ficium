/**
 * @component Conversation
 * @description
 *   What was said in one chat. It opens at its top. After a question the view goes to that question, so the answer
 *   is read from its first line down; it never runs to the bottom by itself.
 *
 *   Give it the chat's id as `key`: another chat starts afresh.
 * @owner Ficium Engineering
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { AssistantMark } from '@/shared/ui'
import { ASSISTANT } from '../config/assistant'
import type { Chat, ChatMessage } from '../types'
import { FormattedReply } from './FormattedReply'

/** A question with what came after it. */
function turnsOf(messages: ChatMessage[]): ChatMessage[][] {
  const turns: ChatMessage[][] = []
  for (const m of messages) {
    if (m.role === 'user' || turns.length === 0) turns.push([m])
    else turns.at(-1)!.push(m)
  }
  return turns
}

export function Conversation({ chat, onRetry }: { chat: Chat; onRetry: () => void }) {
  const turns = turnsOf(chat.messages)
  const last = turns.at(-1)?.[0].id
  const [lastAtOpening] = useState(last)
  /** The question asked here, if any. Its turn is as tall as the screen, so that it can be scrolled to the top. */
  const asked = last === lastAtOpening ? undefined : last
  const askedTurn = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (asked) askedTurn.current?.scrollIntoView({ block: 'start' }) }, [asked])

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [container-type:size] motion-safe:scroll-smooth">
      <div role="log" className="mx-auto flex w-full max-w-[720px] flex-col gap-7 px-5 pt-4 pb-6">
        {turns.map((turn) => {
          const here = turn[0].id === asked
          return (
            <article key={turn[0].id} ref={here ? askedTurn : undefined}
              className={`flex flex-col gap-4 scroll-mt-4 ${here ? 'min-h-[calc(100cqh-2.5rem)]' : ''}`}>
              {turn.map((m) => <Message key={m.id} message={m} />)}
              {turn[0].id === last && chat.state === 'waiting' && <Thinking />}
              {turn[0].id === last && chat.state === 'failed' && (
                <div role="alert">
                  <p className="text-[14.5px] leading-relaxed text-muted">{chat.why}</p>
                  <button type="button" onClick={onRetry}
                    className="mt-3 min-h-11 rounded-xl border border-line-strong bg-white px-4 text-[14px] font-semibold text-ink hover:border-ficium/40 hover:text-ficium transition-colors">
                    Ask again
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}

function Message({ message: { role, text } }: { message: ChatMessage }) {
  if (role === 'user') {
    return (
      <p className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-primary-tint px-4 py-2.5 text-[15.5px] leading-normal text-ink">
        <span className="sr-only">You: </span>{text}
      </p>
    )
  }
  return (
    <div>
      <span className="sr-only">{ASSISTANT.name}: </span>
      <FormattedReply text={text} />
    </div>
  )
}

function Thinking() {
  return (
    <p className="flex items-center gap-2.5 text-[14px] text-muted">
      <AssistantMark size={26} />
      <span className="motion-safe:animate-pulse">{ASSISTANT.name} is thinking…</span>
    </p>
  )
}
