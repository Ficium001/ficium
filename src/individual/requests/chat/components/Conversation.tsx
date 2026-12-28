/** One conversation with one provider: its messages, who knows whom, and what can be sent. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Loader2, Lock, MessageSquare, Send, ShieldCheck, UserCheck } from "lucide-react";
import { itemWords, otherItems } from "@/shared/lib/clientInfo";
import type { ChatMessage, ChatOverview, ChatThread, NewMessage } from "../api/chat";
import { useMessages, useReadWhileOpen, useSendMessage } from "../hooks/useChat";
import { locale } from "@/shared/settings/home";

const CLOSED = {
  other_accepted: "Closed because you accepted another offer.",
  offer_ended: "Closed because this offer has ended.",
} as const;

function privacy(t: ChatThread): string {
  if (t.knows.length > 0) {
    const rest = otherItems(t.knows);
    return `${t.anonymous ? "This provider" : t.name} can see your ${itemWords(t.knows)}${rest.length ? `, not your ${itemWords(rest, "or")}` : ""}.`
      + (t.anonymous ? " You see its name once you accept its offer." : "");
  }
  if (t.anonymous) return "You see this provider's name, and it sees yours, once you accept its offer.";
  return `${t.name} doesn't know who you are.`;
}

function when(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? time : `${d.toLocaleDateString(locale(), { day: "numeric", month: "short" })}, ${time}`;
}

function Bubble({ m, name }: { m: ChatMessage; name: string }) {
  const mine = m.sender_type === "client";
  return (
    <li className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
      <div className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
        mine ? "bg-ficium text-white rounded-br-sm" : "bg-white border border-ink/8 text-ink rounded-bl-sm"}`}>
        {m.body}
      </div>
      <span className="text-[10px] text-muted px-1">{mine ? "You" : name}, {when(m.created_at)}</span>
    </li>
  );
}

export default function Conversation({ requestId, thread, questions, checkedAt }: {
  requestId: string;
  thread: ChatThread;
  questions: ChatOverview["questions"];
  /** When the thread was last refreshed. */
  checkedAt: number;
}) {
  const { data: messages = [], isLoading, isError } = useMessages(requestId, thread.institution_id);
  const send = useSendMessage(requestId, thread.institution_id);
  const [text, setText] = useState("");
  const endRef = useRef<HTMLLIElement>(null);
  useReadWhileOpen(requestId, thread, checkedAt);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: "nearest" }); }, [messages.length]);

  const submit = (message: NewMessage, onSent?: () => void) => {
    if (!send.isPending) send.mutate(message, { onSuccess: onSent });
  };
  const submitText = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (body) submit({ body }, () => setText(""));
  };

  // Questions the provider has not answered yet: asking again would not help.
  const waiting = new Set<string>();
  for (const m of messages) {
    if (m.sender_type === "institution") waiting.clear();
    else if (m.template_code) waiting.add(m.template_code);
  }
  const awaitingAnswer = messages.at(-1)?.sender_type === "client" && thread.state !== "closed";
  const PrivacyIcon = thread.knows.length > 0 ? UserCheck : ShieldCheck;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="px-4 py-3 border-b border-ink/[0.07] shrink-0">
        <h3 className="text-[13px] font-bold text-ink truncate">{thread.name}</h3>
        {thread.state === "open" && (
          <p className="flex items-start gap-1.5 text-[11px] text-muted mt-0.5">
            <PrivacyIcon className="w-3 h-3 mt-px shrink-0" aria-hidden /> {privacy(thread)}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 bg-surface/30 min-h-0">
        {isLoading ? <Loader2 className="w-5 h-5 animate-spin text-muted mx-auto my-8" aria-label="Loading" /> : (
          <ul className="space-y-3">
            {messages.length === 0 && !isError && (
              <li className="text-center py-8 text-[12px] text-muted">
                <MessageSquare className="w-8 h-8 text-ink/15 mx-auto mb-2" aria-hidden />
                No messages yet.
              </li>
            )}
            {messages.map((m) => <Bubble key={m.id} m={m} name={thread.name} />)}
            {awaitingAnswer && <li className="text-[11px] text-muted text-right px-1">You'll get an alert in the app when {thread.name} answers.</li>}
            <li ref={endRef} aria-hidden />
          </ul>
        )}
      </div>

      {(send.isError || isError) && (
        <p role="alert" className="px-4 py-2 text-[11.5px] text-danger-strong bg-danger-soft border-t border-danger-tint shrink-0">
          {send.isError ? send.error.message : "The messages could not be loaded. Check your connection."}
        </p>
      )}

      {thread.state === "closed" ? (
        <p className="flex items-center gap-2 px-4 py-3 border-t border-ink/[0.07] text-[12px] text-muted shrink-0">
          <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden /> {CLOSED[thread.closed_reason ?? "offer_ended"]}
        </p>
      ) : thread.state === "won" ? (
        <form onSubmit={submitText} className="flex items-center gap-2 px-3 py-3 border-t border-ink/[0.07] shrink-0">
          <input
            aria-label={`Message to ${thread.name}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            placeholder="Type a message…"
            className="flex-1 min-w-0 bg-surface rounded-xl px-3.5 py-2.5 text-[13px] outline-hidden border border-transparent focus:border-ficium/30 transition-colors placeholder:text-muted"
          />
          <button type="submit" aria-label="Send" disabled={!text.trim() || send.isPending}
            className="w-10 h-10 bg-ficium hover:bg-ficium-deep disabled:opacity-40 text-white rounded-xl grid place-items-center transition-colors shrink-0">
            {send.isPending ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Send className="w-4 h-4" aria-hidden />}
          </button>
        </form>
      ) : (
        <div className="border-t border-ink/[0.07] px-3 pt-2.5 pb-3 shrink-0">
          <p className="px-1 pb-2 text-[11px] text-muted">Tap a question to send it. You can write freely once you accept an offer.</p>
          <div className="flex flex-wrap gap-1.5 max-h-[132px] overflow-y-auto">
            {questions.map((q) => (
              <button key={q.code} type="button" onClick={() => submit({ templateCode: q.code })}
                disabled={send.isPending || waiting.has(q.code)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-ficium/25 bg-ficium/5 text-ficium text-[12px] font-medium hover:bg-ficium/10 disabled:opacity-50 transition-colors text-left">
                {waiting.has(q.code) && <Check className="w-3 h-3 shrink-0" aria-label="Asked" />}{q.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
