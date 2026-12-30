import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/shared/ui";
import type { Bid } from "@/individual/requests/api/requests";
import type { BidRow } from "../lib/bidFacts";

/** What the bank receives when an offer is accepted (integration.prepare_acceptance). */
const SHARED = ["Name", "Phone", "Email", "Address", "Date of birth", "ID number"];

/** Accepting shares the client's details, and side by side it is easy to tap the wrong bank. */
export function AcceptBidDialog({ bid, rows, others, accepting, error, onConfirm, onClose }: {
  bid: Bid;
  /** This bid's own rows. */
  rows: BidRow[];
  /** Other offers that can still be accepted. */
  others: number;
  accepting: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !accepting) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [accepting, onClose]);

  const named = bid.institutionDisclosure === "named";
  const given = rows.filter((r) => !r.cells[0].blank && r.key !== "accept");
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-ink/50 flex items-center justify-center p-5" onClick={accepting ? undefined : onClose}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="accept-title" aria-describedby="accept-body"
        className="w-full max-w-sm max-h-[calc(100dvh-2.5rem)] overflow-y-auto bg-white rounded-2xl p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <h2 id="accept-title" className="font-display text-[20px] font-bold text-ink leading-tight">
          Accept the offer from {named ? bid.institutionName : "this bank"}?
        </h2>
        <dl className="mt-3 divide-y divide-ink/6">
          {given.map(({ key, label, cells: [{ main, lines }] }) => main ? (
            <div key={key} className="flex items-baseline justify-between gap-4 py-2">
              <dt className="text-[13px] text-muted">{label}</dt>
              <dd className="text-[15px] font-bold text-ink text-right tabular-nums">
                {main}
                {lines.map((line) => <div key={line} className="text-[12px] font-normal text-muted">{line}</div>)}
              </dd>
            </div>
          ) : (
            <div key={key} className="py-2">
              <dt className="text-[13px] text-muted">{label}</dt>
              <dd className="text-[13px] text-ink break-words">{lines.map((line) => <div key={line}>{line}</div>)}</dd>
            </div>
          ))}
        </dl>
        <div id="accept-body">
          <h3 className="text-[15px] font-bold text-ink mt-4 mb-2">What happens next</h3>
          <ol className="space-y-2 text-[13px] text-muted">
            <li><strong className="block text-[14px] text-ink">The bank checks your file</strong>It can still say no. You see the date its answer is due.</li>
            {others > 0 && (
              <li>
                <strong className="block text-[14px] text-ink">Your other {others === 1 ? "offer waits" : "offers wait"}</strong>
                If the bank says no, you can take {others === 1 ? "it" : "one"} until {others === 1 ? "its own end date" : "their own end dates"}.
              </li>
            )}
            <li><strong className="block text-[14px] text-ink">You sign with the bank</strong>Nothing is final until you do.</li>
          </ol>
          <h3 className="text-[15px] font-bold text-ink mt-4 mb-2">{named ? bid.institutionName : "The bank"} will receive your</h3>
          <ul className="flex flex-wrap gap-1.5">
            {SHARED.map((s) => <li key={s} className="text-[13px] text-ink border border-ink/12 rounded-lg px-2.5 py-1">{s}</li>)}
          </ul>
          {!named && <p className="text-[13px] text-muted mt-2">You then see its name.</p>}
        </div>
        {error && <p role="alert" className="text-[13px] text-danger-strong mt-2">{error}</p>}
        <div className="flex flex-col gap-2 mt-4">
          <Button onClick={onConfirm} disabled={accepting}>{accepting ? "Accepting…" : "Accept and share my details"}</Button>
          <Button variant="secondary" onClick={onClose} disabled={accepting} autoFocus>Go back</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
