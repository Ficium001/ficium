/**
 * @component Composer
 * @description The advisor input: mobile quick-chips, the message field with
 *   send, how many messages are left this month, and when they start again.
 * @owner Ficium Engineering
 */

import { useRef } from 'react'
import { Send } from 'lucide-react'
import { AssistantMark } from '@/shared/ui'
import { ASSISTANT } from '../config/assistant'
import { QUICK_CHIPS } from '../config/prompts'
import { useAppSettings } from '@/shared/settings/appSettings'

export function Composer({
  value, onChange, onSubmit, onChip, thinking, exhausted, remaining,
}: {
  value:     string
  onChange:  (v: string) => void
  onSubmit:  () => void
  onChip:    (chip: string) => void
  thinking:  boolean
  exhausted: boolean
  remaining: number
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const freeLimit = useAppSettings()['app.fia_free_messages']

  if (exhausted) {
    const now = new Date()
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
    return (
      <div className="bg-white border border-line rounded-card p-6 text-center shadow-card">
        <AssistantMark size={48} glow className="mx-auto mb-4" />
        <div className="font-display font-bold tracking-display text-[18px] text-ink mb-1">
          {freeLimit === 1 ? '1 message' : `${freeLimit} messages`} used this month
        </div>
        <p className="text-[13px] text-muted max-w-[300px] mx-auto leading-relaxed">
          You can ask {ASSISTANT.name} again from {nextMonth}.
        </p>
      </div>
    )
  }

  const submit = (e: React.FormEvent) => { e.preventDefault(); onSubmit() }

  return (
    <>
      {/* Mobile quick chips */}
      <div className="flex gap-2 overflow-x-auto pb-3 lg:hidden scrollbar-hide">
        {QUICK_CHIPS.map((chip) => (
          <button key={chip} onClick={() => onChip(chip)}
            className="shrink-0 px-3.5 py-2 bg-white border border-line rounded-pill text-[12px] font-semibold
                       text-ink/70 hover:border-ficium/30 hover:text-ficium transition-colors shadow-card">
            {chip}
          </button>
        ))}
      </div>

      <form onSubmit={submit}
        className="flex items-center gap-3 bg-white border border-line rounded-[18px] pl-5 pr-2 py-2 shadow-card
                   focus-within:border-ficium/30 focus-within:ring-2 focus-within:ring-ficium/10 transition-all">
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={`Ask ${ASSISTANT.name} anything about your money…`}
          className="flex-1 text-[15px] text-ink placeholder:text-ink/35 outline-hidden bg-transparent py-2"
          autoComplete="off" autoCorrect="off" autoCapitalize="none"
        />
        <button type="submit" disabled={!value.trim() || thinking} aria-label="Send"
          className="w-11 h-11 rounded-[13px] grid place-items-center text-white shrink-0 shadow-ficium
                     disabled:opacity-40 disabled:cursor-not-allowed transition-transform hover:scale-105 disabled:hover:scale-100 bg-brand">
          <Send size={18} />
        </button>
      </form>

      <div className="flex items-center justify-between mt-2 px-1">
        <p className="text-[11px] text-muted">{ASSISTANT.name} · Not financial advice</p>
        <p className={`text-[11px] font-semibold ${remaining === 1 ? 'text-warn' : 'text-muted'}`}>
          {remaining} message{remaining !== 1 ? 's' : ''} left this month
        </p>
      </div>
    </>
  )
}
