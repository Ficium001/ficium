/** The Chat tab of a request: the providers the client can talk to, and the conversation with one of them. */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2, Lock, MessageSquare } from "lucide-react";
import type { ChatThread } from "../api/chat";
import { useChatOverview } from "../hooks/useChat";
import Conversation from "./Conversation";

/** Providers that don't show their name share one label: tell them apart by their rate. */
function label(t: ChatThread, all: ChatThread[]): string {
  const same = all.filter((x) => x.name === t.name).length > 1;
  return same && t.rate != null ? `${t.name}, ${(t.rate * 100).toFixed(2)}%` : t.name;
}

export default function ChatPanel({ requestId }: { requestId: string }) {
  const [params] = useSearchParams();
  const { data, isError, refetch, dataUpdatedAt } = useChatOverview(requestId);
  const [active, setActive] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const threads = data?.threads ?? [];

  // Once: the provider an alert pointed at, else one with something new to answer, else the first.
  const first = (threads.find((t) => t.institution_id === params.get("bank"))
    ?? threads.find((t) => t.unread > 0 && t.state !== "closed") ?? threads[0])?.institution_id;
  useEffect(() => { if (first) setActive((a) => a ?? first); }, [first]);

  if (!data) {
    return isError ? (
      <div className="m-auto text-center p-6">
        <p className="text-[13px] text-muted mb-3">Your conversations could not be loaded.</p>
        <button type="button" onClick={() => refetch()} className="text-[13px] font-semibold text-ficium">Try again</button>
      </div>
    ) : <Loader2 className="w-5 h-5 animate-spin text-muted m-auto" aria-label="Loading" />;
  }

  const current = threads.find((t) => t.institution_id === active) ?? threads[0];
  if (!current) {
    return (
      <div className="m-auto text-center px-6">
        <MessageSquare className="w-8 h-8 text-ink/15 mx-auto mb-2" aria-hidden />
        <p className="text-[13px] text-muted">When a provider makes you an offer, you can ask it questions here.</p>
      </div>
    );
  }

  // Closed conversations stay readable, out of the way while there is one to answer in.
  const closed = threads.filter((t) => t.state === "closed");
  const fold = !showClosed && current.state !== "closed" && closed.length > 0;
  const shown = fold ? threads.filter((t) => t.state !== "closed") : threads;

  return (
    <>
      {(shown.length > 1 || fold) && (
        <div className="flex gap-1.5 px-3 py-2.5 border-b border-ink/[0.07] overflow-x-auto shrink-0">
          {shown.length > 1 && shown.map((t) => (
            <button key={t.institution_id} type="button" onClick={() => setActive(t.institution_id)}
              aria-pressed={t === current}
              className={`px-3 py-1.5 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                t === current ? "bg-ficium text-white" : "bg-surface text-muted hover:text-ink"}`}>
              {t.state === "closed" && <Lock className="w-2.5 h-2.5" aria-label="Closed" />}
              {label(t, threads)}
              {t.unread > 0 && <span className="min-w-4 px-1 rounded-full bg-danger-bright text-white text-[10px] text-center">{t.unread}</span>}
            </button>
          ))}
          {fold && (
            <button type="button" onClick={() => setShowClosed(true)} className="px-2 py-1.5 text-[12px] text-muted hover:text-ink whitespace-nowrap">
              Show {closed.length} closed
            </button>
          )}
        </div>
      )}
      <Conversation key={current.institution_id} requestId={requestId} nameShared={data.name_shared} questions={data.questions} checkedAt={dataUpdatedAt}
        thread={{ ...current, name: label(current, threads) }} />
    </>
  );
}
