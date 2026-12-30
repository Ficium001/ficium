/**
 * @component ChatHistory
 * @description Starting a new chat, and the ones before it by day. At the side on a wide screen, in a panel on a phone.
 * @owner Ficium Engineering
 */

import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { SquarePen, Trash2 } from 'lucide-react'
import { LoadError } from '@/shared/ui'
import { useChatHistory, useDeleteChat } from '../hooks/useChatHistory'
import { byDay } from '../lib/history'
import type { ChatSummary } from '../types'

export function ChatHistory({ openId, inPanel = false }: {
  /** The chat on screen. */
  openId?: string
  /** In the panel, a choice takes the panel's place in the browser's history, so going back doesn't open it again. */
  inPanel?: boolean
}) {
  const { query, chats } = useChatHistory()

  return (
    <nav aria-label="History" className="flex h-full flex-col">
      <div className="p-3">
        <Link to="/advisor" replace={inPanel}
          className="flex h-11 items-center gap-2.5 rounded-xl border border-line-strong bg-white px-3.5 text-[14px] font-semibold text-ink no-underline hover:border-ficium/40 hover:text-ficium transition-colors">
          <SquarePen size={16} aria-hidden /> New chat
        </Link>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-4">
        <LoadError what="Your chats" of={[query]} />
        {query.isPending && !query.isPaused && (
          <div aria-hidden className="space-y-2 px-1 pt-2 motion-safe:animate-pulse">
            {['w-4/5', 'w-3/5', 'w-2/3'].map((w) => <div key={w} className={`h-4 rounded-md bg-ink/6 ${w}`} />)}
          </div>
        )}
        {query.data && chats.length === 0 && <p className="px-3 pt-2 text-[13px] leading-relaxed text-muted">Your chats will be here.</p>}

        {byDay(chats).map(({ heading, chats: some }) => (
          <section key={heading} className="mb-4">
            <h2 className="px-3 pb-1 pt-2 text-[12px] font-semibold text-muted">{heading}</h2>
            <ul>{some.map((c) => <Row key={c.id} chat={c} open={c.id === openId} inPanel={inPanel} />)}</ul>
          </section>
        ))}
        {query.hasNextPage && (
          <button type="button" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}
            className="min-h-11 w-full rounded-xl text-[13px] font-semibold text-ficium hover:bg-ink/4">
            {query.isFetchingNextPage ? 'Loading…' : query.isFetchNextPageError ? 'Couldn’t load more. Try again' : 'Show older'}
          </button>
        )}
      </div>
    </nav>
  )
}

function Row({ chat, open, inPanel }: { chat: ChatSummary; open: boolean; inPanel: boolean }) {
  const [asking, setAsking] = useState(false)
  const remove = useDeleteChat()
  const navigate = useNavigate()

  if (asking) {
    return (
      <li className="rounded-xl bg-danger-soft px-3 py-2 text-[13px]">
        <p className="truncate font-semibold text-ink">{chat.title}</p>
        <p role={remove.isError ? 'alert' : undefined} className="text-muted">
          {remove.isError ? 'It couldn’t be deleted. Try again.' : 'Delete this chat for good?'}
        </p>
        <div className="-ml-2 flex">
          <button type="button" disabled={remove.isPending} className="min-h-11 px-2 font-semibold text-danger-strong"
            onClick={() => remove.mutate(chat.id, { onSuccess: () => { if (open) void navigate('/advisor', { replace: true }) } })}>
            {remove.isPending ? 'Deleting…' : 'Delete'}
          </button>
          <button type="button" autoFocus onClick={() => setAsking(false)} className="min-h-11 px-3 font-semibold text-ink">Keep</button>
        </div>
      </li>
    )
  }

  return (
    <li className={`group relative rounded-xl transition-colors ${open ? 'bg-ficium/8' : 'hover:bg-ink/4'}`}>
      <Link to={`/advisor/${chat.id}`} replace={inPanel} aria-current={open ? 'page' : undefined}
        className={`block truncate py-2 pl-3 pr-3 text-[14px] leading-5 no-underline group-focus-within:pr-10 group-hover:pr-10 pointer-coarse:py-3 pointer-coarse:pr-10 ${open ? 'font-semibold text-ficium' : 'text-fg-2'}`}>
        {chat.title}
      </Link>
      <button type="button" onClick={() => { remove.reset(); setAsking(true) }} aria-label={`Delete “${chat.title}”`}
        className="absolute inset-y-0 right-0 grid w-10 place-items-center text-fg-subtle opacity-0 transition-opacity hover:text-danger-strong
                   focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <Trash2 size={15} aria-hidden />
      </button>
    </li>
  )
}
