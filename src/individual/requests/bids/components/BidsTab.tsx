/**
 * @module requests/bids/components/BidsTab
 * The offers on one request. Shows facts and lets the client sort them; it never says which one to take
 * (the rules are in ../lib/bidFacts).
 */
import { useEffect, useState } from "react";
import { CheckCircle, Clock } from "lucide-react";
import { Card } from "@/shared/ui";
import type { Bid, RequestDetail } from "@/individual/requests/api/requests";
import { bidKind, bidNotes, bidRows, canStillAccept, sortBids, sortOptions, type BidSort } from "../lib/bidFacts";
import { AcceptBidDialog } from "./AcceptBidDialog";
import { BidCard } from "./BidCard";
import { BidCompare } from "./BidCompare";
import { AfterAccept, RefusedNotice } from "@/individual/requests/accepted/AfterAccept";
import { BiddingClosedState, DealDeclinedState } from "./ClosedStates";

function useCountdown(deadline: string | null) {
  const [ms, setMs] = useState(() => deadline ? new Date(deadline).getTime() - Date.now() : null);
  useEffect(() => {
    if (!deadline) return;
    const tick = () => setMs(new Date(deadline).getTime() - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadline]);
  if (ms === null || ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return { h, m, s, urgent: ms < 2 * 3_600_000 };
}

/** The current time, refreshed so an offer that ends while you read stops being acceptable. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(id); }, [everyMs]);
  return now;
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-MU", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const VIEWS = [{ key: "side", label: "Side by side" }, { key: "single", label: "One by one" }] as const;

const chip = (active: boolean) =>
  ["px-3.5 py-2 rounded-pill text-[13px] font-semibold border transition-colors",
    active ? "bg-ficium border-ficium text-white" : "bg-white border-ink/12 text-ink hover:border-ink/30"].join(" ");

export function BidsTab({ bids, request, sort, onSort, onAccept }: {
  bids: Bid[];
  request: RequestDetail;
  /** Kept by the page, so the client's choice survives a trip to another tab. */
  sort: BidSort;
  onSort: (sort: BidSort) => void;
  /** Resolves to what went wrong, or null once the offer is accepted. */
  onAccept: (bid: Bid) => Promise<string | null>;
}) {
  const [view, setView] = useState<(typeof VIEWS)[number]["key"]>("side");
  const [chosen, setChosen] = useState<Bid | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const countdown = useCountdown(request.decisionDeadline);
  const now = useNow(30_000);

  if (request.status === "deal_declined") return <DealDeclinedState requestId={request.id} />;
  if (request.status === "accepted" && request.acceptance) return <AfterAccept request={request} acceptance={request.acceptance} held={bids} />;
  if (request.status === "accepted") {
    return (
      <div className="flex items-start gap-3 px-4 py-4 bg-success-soft border border-success-line rounded-2xl">
        <CheckCircle size={20} className="text-success-strong shrink-0 mt-0.5" />
        <div>
          <div className="text-[15px] font-bold text-ink">You accepted an offer</div>
          <p className="text-[13px] text-muted mt-0.5">Follow it in the Progress tab.</p>
        </div>
      </div>
    );
  }

  const open   = request.status === "open";
  const kind   = bidKind(request.productType);
  const sorts  = sortOptions(bids, kind);
  const sorted = sortBids(bids, kind, sort, now);
  const asked  = { amount: request.amount, termMonths: request.preferredTermMonths };
  const rows   = bidRows(sorted, kind, asked);
  const choose = open ? (bid: Bid) => { setError(null); setChosen(bid); } : undefined;
  const ended  = (bid: Bid) => !canStillAccept(bid, now);
  // Bidding can be over while offers can still be accepted, each until its own date.
  const choosing = open && bids.length > 0 && !!request.decisionDeadline && Date.parse(request.decisionDeadline) <= now;
  const lastDate = bids.filter((b) => !ended(b)).map((b) => b.acceptBy).filter((d): d is string => !!d).sort().at(-1);

  const confirm = async () => {
    if (!chosen) return;
    setAccepting(true);
    setError(null);
    const problem = await onAccept(chosen);
    setAccepting(false);
    if (problem) setError(problem); else setChosen(null);
  };

  return (
    <div>
      {request.acceptance?.answer === "declined" && (
        <RefusedNotice acceptance={request.acceptance} left={bids.filter((b) => !ended(b)).length} />
      )}
      {open && countdown && (
        <div className={`flex items-center gap-3 px-4 py-3 mb-5 rounded-2xl border text-[13px] ${
          countdown.urgent
            ? "bg-danger-soft border-danger-line text-danger-strong"
            : "bg-warning-soft border-warning-tint text-warning-strong"
        }`}>
          <Clock size={15} className="shrink-0" />
          <span>Bidding closes in{" "}
            <strong className="tabular-nums">
              {countdown.h > 0 ? `${countdown.h}h ` : ""}{String(countdown.m).padStart(2, "0")}m {String(countdown.s).padStart(2, "0")}s
            </strong>
          </span>
        </div>
      )}

      {choosing && (
        <div className="flex items-center gap-3 px-4 py-3 mb-5 rounded-2xl border bg-warning-soft border-warning-tint text-warning-strong text-[13px]">
          <Clock size={15} className="shrink-0" />
          <span>Bidding has closed. {bids.every(ended) ? "These offers have ended."
            : lastDate ? <>You can accept an offer until <strong>{dateTime(lastDate)}</strong>.</>
            : "You can still accept an offer."}</span>
        </div>
      )}

      {!open && <BiddingClosedState requestId={request.id} status={request.status} bidCount={bids.length} />}

      {bids.length === 0 && open && (
        <Card className="text-center py-10">
          <div className="w-12 h-12 rounded-2xl bg-ink/5 grid place-items-center mx-auto mb-3">
            <Clock size={22} className="text-muted" />
          </div>
          <div className="font-semibold mb-1">Awaiting offers</div>
          <div className="text-sm text-muted max-w-[240px] mx-auto">Providers will submit offers once they review your request.</div>
        </Card>
      )}

      {bids.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h2 className="font-display text-[24px] font-bold text-ink leading-tight whitespace-nowrap">
              {bids.length} offer{bids.length === 1 ? "" : "s"}
            </h2>
            {bids.length > 1 && (
              <div role="group" aria-label="How to show the offers" className="inline-flex p-1 rounded-pill bg-ink/5 shrink-0">
                {VIEWS.map((v) => (
                  <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}
                    className={["px-3 py-1.5 rounded-pill text-[13px] font-semibold transition-colors",
                      view === v.key ? "bg-white text-ink shadow-xs" : "text-muted"].join(" ")}>
                    {v.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-[14px] text-muted mt-1 mb-4">
            {!open ? "" : bids.length === 1 ? "The choice is yours." : "The choice is yours. Ficium doesn't recommend one."}
          </p>

          {bids.length > 1 && sorts.length > 0 && (
            <div role="group" aria-labelledby="sort-label" className="mb-4">
              <div id="sort-label" className="text-[13px] font-semibold text-ink mb-2">Sort by what matters to you</div>
              <div className="flex flex-wrap gap-2">
                {sorts.map((o) => (
                  <button key={o.key} type="button" aria-pressed={sort === o.key} onClick={() => onSort(o.key)} className={chip(sort === o.key)}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {bids.length > 1 && view === "side" ? (
            <BidCompare bids={sorted} rows={rows} ended={ended} onAccept={choose} />
          ) : (
            <div className="flex flex-col gap-3">
              {sorted.map((b, i) => <BidCard key={b.id} bid={b} rows={rows} index={i} ended={ended(b)} onAccept={choose} />)}
            </div>
          )}

          <ul className="mt-4 space-y-1.5">
            {bidNotes(sorted, kind).map((note) => <li key={note} className="text-[13px] text-muted leading-snug">{note}</li>)}
          </ul>
        </>
      )}

      {chosen && (
        <AcceptBidDialog bid={chosen} rows={bidRows([chosen], kind, asked)} others={bids.filter((b) => b.id !== chosen.id && !ended(b)).length} accepting={accepting} error={error}
          onConfirm={confirm} onClose={() => setChosen(null)} />
      )}
    </div>
  );
}
