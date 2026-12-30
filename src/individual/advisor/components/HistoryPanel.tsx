/**
 * @component HistoryPanel
 * @description The history on a phone: slides in over the chat from the left. Closed by a tap beside it, Esc, or going back.
 *
 *   Not a <dialog>: the browser draws an open one over everything, so also over the app's lock screen (AppLockGate).
 * @owner Ficium Engineering
 */

import { useLayoutEffect, useRef } from 'react'
import { ChatHistory } from './ChatHistory'

export function HistoryPanel({ openId, onClose }: { openId?: string; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    panel.current?.focus()
    return () => { requestAnimationFrame(() => opener?.focus()) }
  }, [])

  return (
    <div className="fixed inset-0 z-50">
      <div aria-hidden onClick={onClose} className="absolute inset-0 bg-ink/40 transition-opacity duration-200 starting:opacity-0" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label="History" tabIndex={-1}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
        className="relative h-full w-[84vw] max-w-[320px] bg-paper shadow-lift outline-hidden
                   transition-transform duration-200 ease-swift starting:-translate-x-full">
        <ChatHistory openId={openId} inPanel />
      </div>
    </div>
  )
}
