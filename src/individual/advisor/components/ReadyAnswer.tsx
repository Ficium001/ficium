/**
 * @component ReadyAnswer
 * @description Above the message box: common questions that look like what is being typed, and the answer of the one
 *   tapped. What was typed stays, to send anyway.
 * @owner Ficium Engineering
 */

import { useState } from 'react'
import { MessageCircleQuestionMark, X } from 'lucide-react'
import { countFaq } from '../api/faqs'
import { matchFaqs } from '../lib/matchFaqs'
import type { Faq } from '../types'
import { FormattedReply } from './FormattedReply'

export function ReadyAnswer({ typed, faqs }: { typed: string; faqs: readonly Faq[] }) {
  const [open, setOpen] = useState<Faq>()

  if (open) {
    return (
      <section aria-label={open.question} className="mb-2 rounded-2xl border border-line-strong bg-white">
        <div className="flex items-start gap-2 pl-4">
          <h2 className="min-w-0 flex-1 pt-3 text-[14.5px] font-semibold leading-snug text-ink">{open.question}</h2>
          <button type="button" autoFocus aria-label="Close" onClick={() => setOpen(undefined)} className="grid h-11 w-11 shrink-0 place-items-center text-muted hover:text-ink"><X size={18} aria-hidden /></button>
        </div>
        <div className="max-h-[38dvh] overflow-y-auto overscroll-contain px-4 pb-4 pt-1"><FormattedReply text={open.answer} /></div>
      </section>
    )
  }

  const matches = matchFaqs(typed, faqs)
  if (matches.length === 0) return null
  return (
    <ul aria-label="Ready answers" className="mb-2 divide-y divide-line rounded-2xl border border-line bg-white px-3.5">
      {matches.map((f) => (
        <li key={f.id}>
          <button type="button" onClick={() => { countFaq(f.id, 'opened'); setOpen(f) }}
            className="flex min-h-11 w-full items-center gap-2.5 py-1.5 text-left text-[14px] leading-snug text-ink hover:text-ficium transition-colors">
            <MessageCircleQuestionMark size={16} aria-hidden className="shrink-0 text-ficium" />{f.question}
          </button>
        </li>
      ))}
    </ul>
  )
}
