/**
 * @component Composer
 * @description Where a client types a question, with how many messages are left this month, or when they start again.
 * @owner Ficium Engineering
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { useAppSettings } from '@/shared/settings/appSettings'
import { ASSISTANT } from '../config/assistant'
import type { Faq } from '../types'
import { ReadyAnswer } from './ReadyAnswer'

export function Composer({ onSend, ready, remaining, faqs = [] }: {
  onSend:    (question: string) => void
  /** False while an answer is on its way. Typing the next question goes on. */
  ready:     boolean
  remaining: number
  /** Offered while typing something like them. */
  faqs?:     readonly Faq[]
}) {
  const [sent, setSent] = useState(0)
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const freeLimit = useAppSettings()['app.fia_free_messages']

  // As tall as what is typed, up to max-h.
  useLayoutEffect(() => {
    const b = box.current
    if (!b) return
    b.style.height = 'auto'
    b.style.height = `${b.scrollHeight}px`
  }, [text])

  if (remaining === 0) {
    const now = new Date()
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 pb-6 pt-2 text-center">
        <div className="rounded-2xl border border-line bg-white px-4 py-3">
          <p className="text-[14px] font-semibold text-ink">{freeLimit === 1 ? '1 message' : `${freeLimit} messages`} used this month</p>
          <p className="mt-0.5 text-[13px] text-muted">You can ask {ASSISTANT.name} again from {nextMonth}.</p>
        </div>
      </div>
    )
  }

  const canSend = ready && text.trim() !== ''
  const submit = () => {
    if (!canSend) return
    onSend(text)
    setText('')
    setSent(sent + 1)
    // On a phone, put the keyboard away: the answer needs the room.
    if (window.matchMedia('(pointer: coarse)').matches) box.current?.blur()
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }} className="mx-auto w-full max-w-[720px] px-4 pb-4 pt-2">
      <ReadyAnswer key={sent} typed={text} faqs={faqs} />
      <div className="flex items-end gap-2 rounded-[24px] border border-line-strong bg-white p-1 pl-4 transition-shadow
                      focus-within:border-ficium/40 focus-within:ring-4 focus-within:ring-ficium/8">
        {/* 16px: below that an iPhone zooms in on the box. */}
        <textarea ref={box} rows={1} value={text} maxLength={4000} enterKeyHint="send"
          aria-label={`Ask ${ASSISTANT.name}`} placeholder={`Ask ${ASSISTANT.name}…`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            submit()
          }}
          className="max-h-36 min-w-0 flex-1 resize-none bg-transparent py-2.5 text-[16px] leading-6 text-ink outline-hidden placeholder:text-fg-subtle" />
        <button type="submit" disabled={!canSend} aria-label="Send"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ficium text-white transition-colors hover:bg-ficium-deep
                     disabled:bg-ink/6 disabled:text-fg-subtle">
          <ArrowUp size={20} aria-hidden />
        </button>
      </div>
      <div className="mt-2 flex justify-between gap-3 px-2 text-[11.5px] text-muted">
        <span>{ASSISTANT.name} can be wrong. Not financial advice.</span>
        <span className={remaining === 1 ? 'font-semibold text-warning-strong' : ''}>{remaining} left this month</span>
      </div>
    </form>
  )
}
