/**
 * @component CommonQuestions
 * @description Common questions by topic; a tap opens the ready answer in its place. Fixie can be asked how it applies
 *   to the client.
 * @owner Ficium Engineering
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronLeft } from 'lucide-react'
import { ASSISTANT } from '../config/assistant'
import { countFaq } from '../api/faqs'
import type { Faq } from '../types'
import { FormattedReply } from './FormattedReply'

export function CommonQuestions({ faqs, onAsk }: {
  faqs: Faq[]
  /** Left out when no messages are left this month. */
  onAsk?: (question: string) => void
}) {
  const [open, setOpen] = useState<string>()
  const topics = [...new Set(faqs.map((f) => f.topic))]

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-[720px] px-5 pb-6 pt-3">
        <Link to="/advisor" replace className="-ml-1.5 inline-flex min-h-11 items-center gap-1 text-[14px] font-semibold text-muted no-underline hover:text-ficium">
          <ChevronLeft size={18} aria-hidden /> Back
        </Link>
        <h1 className="font-display text-[26px] font-bold leading-[1.1] text-ink">Common questions</h1>
        <p className="mt-2 text-[14.5px] text-muted">Ready answers. They use none of your messages.</p>

        {topics.map((topic) => (
          <section key={topic} className="mt-6">
            <h2 className="pb-1 text-[12.5px] font-semibold text-muted">{topic}</h2>
            <ul className="divide-y divide-line border-y border-line">
              {faqs.filter((f) => f.topic === topic).map((f) => (
                <li key={f.id}>
                  <h3>
                    <button type="button" aria-expanded={open === f.id} onClick={() => {
                      if (open !== f.id) countFaq(f.id, 'opened')
                      setOpen(open === f.id ? undefined : f.id)
                    }} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left text-[15px] text-ink hover:text-ficium transition-colors aria-expanded:font-semibold">
                      {f.question}
                      <ChevronDown size={17} aria-hidden className={`shrink-0 text-fg-subtle transition-transform ${open === f.id ? 'rotate-180' : ''}`} />
                    </button>
                  </h3>
                  {open === f.id && (
                    <div className="pb-5">
                      <FormattedReply text={f.answer} />
                      {onAsk && (
                        <button type="button" onClick={() => { countFaq(f.id, 'asked'); onAsk(`${f.question} What does that mean in my case?`) }}
                          className="mt-4 min-h-11 rounded-xl border border-line-strong bg-white px-4 text-[14px] font-semibold text-ink hover:border-ficium/40 hover:text-ficium transition-colors">
                          Ask {ASSISTANT.name} about my case
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
