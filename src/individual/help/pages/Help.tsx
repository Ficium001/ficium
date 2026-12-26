/**
 * Help: the borrower writes to Ficium, sees where it stands, and reads and answers our replies.
 * /help?document=<id> starts with a document that was sent to a bank by mistake.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api, type Answer } from "@/shared/lib/api";
import { PageShell } from "@/shared/ui";
import { DOC_TYPE_LABELS, type VaultDocType, type VaultDocument } from "../../vault/api/vault";

type Kind = "document" | "problem" | "question" | "complaint";
type Status = "sent" | "in_review" | "needs_you" | "answered" | "withdrawn";
interface HelpRequest {
  id: string; ref: string; kind: Kind; status: Status; created_at: string; updated_at: string;
  document: { id: string; doc_type: VaultDocType; file_name: string; doc_date: string | null; unlocked_until: string | null } | null;
  messages: { from_client: boolean; body: string; at: string }[];
}

const KEY = ["help"];
const KINDS: Record<Kind, string> = { document: "Wrong document sent", problem: "Something isn't working", question: "Question", complaint: "Complaint" };
const STATUS: Record<Status, { label: string; cls: string }> = {
  sent:      { label: "Sent",             cls: "bg-ink/6 text-muted" },
  in_review: { label: "We're on it",      cls: "bg-ficium/10 text-ficium" },
  needs_you: { label: "Your reply needed", cls: "bg-warning-soft text-warning-strong" },
  answered:  { label: "Answered",         cls: "bg-success-soft text-success-strong" },
  withdrawn: { label: "Withdrawn",        cls: "bg-ink/6 text-muted" },
};
const isOpen = (r: HelpRequest) => r.status !== "answered" && r.status !== "withdrawn";
const when = (s: string) => new Date(s).toLocaleString("en-MU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const TEXT = "w-full rounded-xl border border-line bg-white px-3 py-2.5 text-[16px] text-ink";
const PRIMARY = "min-h-11 px-5 rounded-xl bg-ficium text-white text-[14px] font-semibold disabled:opacity-50";

async function must<T>(answer: Promise<Answer<T>>): Promise<T> {
  const { data, error } = await answer;
  if (error) throw new Error(error.message);
  return data;
}

function useChange<I>(send: (input: I) => Promise<Answer<HelpRequest>>, then: () => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (i: I) => must(send(i)), onSuccess: () => { then(); void qc.invalidateQueries({ queryKey: KEY }); } });
}

function Problem({ error }: { error: Error | null }) {
  return error && <p role="alert" className="text-[14px] text-danger-strong">{error.message}</p>;
}

function NewRequest({ documentId, onDone }: { documentId: string | null; onDone: () => void }) {
  const [kind, setKind] = useState<Kind>(documentId ? "document" : "question");
  const [text, setText] = useState("");
  const doc = useQuery({ queryKey: ["help-document", documentId], enabled: !!documentId,
    queryFn: () => must(api.get<VaultDocument | null>(`/vault/documents/${documentId}`)) });
  const ask = useChange((_: void) => api.post<HelpRequest>("/help", { kind, text, ...(documentId && { documentId }) }), onDone);
  return (
    <form className="rounded-2xl bg-white border border-line p-4 space-y-3 mb-6" onSubmit={(e) => { e.preventDefault(); ask.mutate(); }}>
      {documentId ? (
        <div>
          <p className="text-[15px] font-semibold text-ink">{doc.data ? `${DOC_TYPE_LABELS[doc.data.doc_type]}: ${doc.data.file_name}` : "The document you sent"}</p>
          <p className="text-[14px] text-muted mt-1">It is locked because a bank has it. If it was a genuine mistake, we can open it so you can send the right one.</p>
        </div>
      ) : (
        <label className="block text-[14px] font-semibold text-ink">What is it about?
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={`${TEXT} mt-1.5 min-h-11 font-normal`}>
            {(["question", "problem", "complaint"] as const).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
          </select>
        </label>
      )}
      <label className="block text-[14px] font-semibold text-ink">{documentId ? "What is wrong with it?" : "Tell us what happened"}
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2000} required minLength={10}
          placeholder={documentId ? "For example: I sent October, the bank asked for November." : undefined} className={`${TEXT} mt-1.5 font-normal`} />
      </label>
      <p className="text-[13px] text-muted">Never write a password or a code here. We will not ask for one.</p>
      <Problem error={ask.error} />
      <div className="flex gap-3">
        <button type="submit" disabled={ask.isPending || text.trim().length < 10} className={PRIMARY}>{ask.isPending ? "Sending…" : "Send to Ficium"}</button>
        <button type="button" onClick={onDone} className="min-h-11 px-2 text-[14px] text-muted">Cancel</button>
      </div>
    </form>
  );
}

function Conversation({ r }: { r: HelpRequest }) {
  const [text, setText] = useState("");
  const [sure, setSure] = useState(false);
  const reply = useChange((_: void) => api.post<HelpRequest>(`/help/${r.id}/messages`, { text }), () => setText(""));
  const withdraw = useChange((_: void) => api.post<HelpRequest>(`/help/${r.id}/withdraw`), () => undefined);
  return (
    <div className="border-t border-line px-4 py-4 space-y-3">
      {r.document && <p className="text-[14px] text-muted">About: <span className="text-ink break-all">{r.document.file_name}</span></p>}
      {r.document?.unlocked_until && (
        <p className="text-[14px] text-ink bg-warning-soft rounded-xl px-3 py-2.5">
          You can correct it until {when(r.document.unlocked_until)}. Open <Link to="/requests" className="font-semibold text-ficium">your request</Link> and send the right one to the bank.
        </p>
      )}
      <ol className="space-y-3">
        {r.messages.map((m, i) => (
          <li key={i} className={m.from_client ? "" : "rounded-xl bg-ficium/5 px-3 py-2.5"}>
            <p className="text-[13px] text-muted">{m.from_client ? "You" : "Ficium"}, {when(m.at)}</p>
            <p className="text-[15px] text-ink whitespace-pre-wrap break-words">{m.body}</p>
          </li>
        ))}
      </ol>
      {isOpen(r) && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); reply.mutate(); }}>
          <textarea aria-label="Your reply" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={2000} placeholder="Add something" className={TEXT} />
          <Problem error={reply.error ?? withdraw.error} />
          <div className="flex gap-3">
            <button type="submit" disabled={!text.trim() || reply.isPending} className={PRIMARY}>Send</button>
            <button type="button" disabled={withdraw.isPending} onClick={() => (sure ? withdraw.mutate() : setSure(true))} className="min-h-11 px-2 text-[14px] text-muted">
              {sure ? "Yes, withdraw it" : "I don't need this any more"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function Help() {
  const [params, setParams] = useSearchParams();
  const documentId = params.get("document");
  const [writing, setWriting] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const all = useQuery({ queryKey: KEY, queryFn: () => must(api.get<HelpRequest[]>("/help")) });
  // Already asked about this document: show that conversation, not a second form.
  const asked = documentId ? all.data?.find((r) => r.document?.id === documentId && isOpen(r)) : undefined;
  const form = !!all.data && !asked && (writing || !!documentId);
  const close = () => { setWriting(false); if (documentId) setParams({}, { replace: true }); };

  return (
    <PageShell>
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-8">
        <Link to="/profile" className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink mb-3">
          <ArrowLeft size={16} aria-hidden /> Profile
        </Link>
        <h1 className="font-display text-[28px] font-extrabold text-ink leading-tight">Help</h1>
        <p className="text-[14px] text-muted mt-2 mb-5">Write to the people at Ficium. We answer here and by email. For your loan itself, use the chat with your bank.</p>

        {all.isError && (
          <p role="alert" className="text-[14px] text-ink">{all.error.message}{" "}
            <button type="button" onClick={() => void all.refetch()} className="min-h-11 px-2 font-semibold text-ficium">Try again</button></p>
        )}
        {form ? <NewRequest key={documentId} documentId={documentId} onDone={close} />
          : all.data && <button type="button" onClick={() => setWriting(true)} className={`${PRIMARY} mb-6`}>Write to us</button>}

        {!!all.data?.length && (
          <ul className="space-y-3">
            {all.data.map((r) => {
              const open = shown === null ? r.id === asked?.id || r.status === "needs_you" : shown === r.id;
              return (
                <li key={r.id} className="rounded-2xl bg-white border border-line overflow-hidden">
                  <button type="button" aria-expanded={open} onClick={() => setShown(open ? "" : r.id)} className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold text-ink">{KINDS[r.kind]}</span>
                      <span className="block text-[13px] text-muted">{r.ref}, {when(r.updated_at)}</span>
                    </span>
                    <span className={`shrink-0 px-2.5 py-1 rounded-pill text-[12px] font-semibold ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                  </button>
                  {open && <Conversation r={r} />}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </PageShell>
  );
}
