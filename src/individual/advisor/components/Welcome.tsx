/**
 * @component Welcome
 * @description A new chat before the first question: a greeting, a few questions to tap, and what Fixie can and
 *   cannot see. Never a figure: it has not looked at anything yet.
 * @owner Ficium Engineering
 */

import { Link } from 'react-router-dom'
import { ArrowUpRight, MessageCircleQuestionMark } from 'lucide-react'
import { AssistantMark } from '@/shared/ui'
import { ASSISTANT, greetingFor } from '../config/assistant'
import { SUGGESTIONS } from '../config/prompts'

export function Welcome({ firstName, commonQuestions, onAsk }: {
  firstName?: string
  /** There are common questions with ready answers. */
  commonQuestions: boolean
  /** Left out when no messages are left this month: then there is nothing to tap. */
  onAsk?: (question: string) => void
}) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
      <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-center px-5 py-4">
        <AssistantMark size={42} />
        <h1 className="mt-4 font-display text-[26px] sm:text-[32px] font-bold leading-[1.1] text-ink">
          {greetingFor()}{firstName && `, ${firstName}`}
        </h1>
        {onAsk && (
          <>
            <p className="mt-2 text-[16px] text-muted">What would you like to work out?</p>
            <ul className="mt-5 divide-y divide-line border-y border-line">
              {(commonQuestions ? SUGGESTIONS.slice(0, -1) : SUGGESTIONS).map((question) => (
                <li key={question}>
                  <button type="button" onClick={() => onAsk(question)}
                    className="group flex min-h-11.5 w-full items-center justify-between gap-3 text-left text-[15px] text-ink hover:text-ficium transition-colors">
                    {question}
                    <ArrowUpRight size={16} aria-hidden className="shrink-0 text-fg-subtle group-hover:text-ficium transition-colors" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {commonQuestions && (
          <Link to="/advisor?questions" className={`flex min-h-12 items-center gap-2.5 text-[15px] font-semibold text-ficium no-underline ${onAsk ? 'border-b border-line' : 'mt-4'}`}>
            <MessageCircleQuestionMark size={18} aria-hidden /> Common questions
            <span className="ml-auto text-[12.5px] font-normal text-muted">uses no message</span>
          </Link>
        )}

        <p className="mt-4 text-[12.5px] leading-relaxed text-muted">
          {ASSISTANT.name} is an AI, {ASSISTANT.poweredBy}. It sees the financial profile you filled in, not your bank
          accounts, cards or insurance.
        </p>
      </div>
    </div>
  )
}
