import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/shared/ui";
import type { Bid } from "@/individual/requests/api/requests";
import type { BidRow } from "../lib/bidFacts";

/** Accepting is final and shares the client's details, and side by side it is easy to tap the wrong bank. */
export function AcceptBidDialog({ bid, rows, accepting, error, onConfirm, onClose }: {
  bid: Bid;
  /** This bid's own rows. */
  rows: BidRow[];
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
        <p id="accept-body" className="text-[13px] text-muted mt-2">
          You can accept one offer only, and the others will close.{" "}
          {named ? "The bank gets your name and contact details." : "The bank gets your name and contact details, and you see its name."}
        </p>
        {error && <p role="alert" className="text-[13px] text-danger-strong mt-2">{error}</p>}
        <div className="flex flex-col gap-2 mt-4">
          <Button onClick={onConfirm} disabled={accepting}>{accepting ? "Accepting…" : "Accept this offer"}</Button>
          <Button variant="secondary" onClick={onClose} disabled={accepting} autoFocus>Go back</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
