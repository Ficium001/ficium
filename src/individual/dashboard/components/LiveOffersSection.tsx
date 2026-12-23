/**
 * LiveOffersSection
 *
 * Shows the live bids on the user's open requests — the core value-prop
 * of Ficium made visible on the home screen. Every bank gets the same row,
 * in the order the offers arrived: the app doesn't rank or recommend.
 *
 * Layout:
 *   - Section header with "View all →"
 *   - Active request selector (if multiple)
 *   - Bid rows: avatar | name, monthly payment, age | rate
 *
 * Data: reads from the requests + bids already cached by React Query
 * so there are no extra network calls on mount.
 */

import { useState }                  from "react";
import { useNavigate }               from "react-router-dom";
import { ChevronRight, Clock, Users } from "lucide-react";
import { useMyRequests, useMyOpenRequestBids } from "@/individual/requests/hooks/useRequests";
import type { RequestSummary }       from "@/individual/requests/api/requests";
import type { Bid }                  from "@/individual/requests/api/requests";
import { bidKind, bidFigures, rateRange, sortBids, yearlyFigures } from "@/individual/requests/bids/lib/bidFacts";
import { BidderAvatar }              from "@/individual/requests/bids/components/Bidder";
import { formatAmount, formatDistanceToNow, formatRate } from "@/shared/lib/format";

// ─── helpers ──────────────────────────────────────────────────

const PRODUCT_LABELS: Record<string, string> = {
  mortgage:           "Home Loan",
  personal_loan:      "Personal Loan",
  credit_card:        "Credit Card",
  leasing:            "Vehicle Loan",
  business_loan:      "Business Loan",
  sme_loan:           "SME Loan",
  fixed_deposit:      "Fixed Deposit",
  investment_account: "Investment",
  overdraft:          "Overdraft",
};

function productLabel(type: string) {
  return PRODUCT_LABELS[type] ?? "Request";
}

function fmtAmt(n: number) {
  if (n >= 1_000_000) return `Rs ${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `Rs ${(n / 1_000).toFixed(0)}k`;
  return `Rs ${n}`;
}

// ─── sub-components ───────────────────────────────────────────

/** One offer. Every bank gets the same row. */
function BidRow({
  bid,
  yearly,
  aprName,
  request,
}: {
  bid:     Bid;
  /** The APR or interest rate, a decimal fraction. */
  yearly:  number;
  /** What the APR is called here; null when it is an interest rate. */
  aprName: string | null;
  request: RequestSummary;
}) {
  const navigate = useNavigate();
  const { monthly } = bidFigures(bid, bidKind(request.productType));
  const figure = `${formatRate(yearly)}${aprName ? ` ${aprName}` : ""}`;
  const details = [
    monthly !== null && `${formatAmount(Math.round(monthly))} a month`,
    bid.rateType === "variable" && "Variable",
    formatDistanceToNow(bid.submittedAt),
  ].filter(Boolean).join(" · ");

  return (
    <button
      type="button"
      className="w-full flex items-center gap-3 px-4 py-3.5 rounded-[14px] text-left transition-colors bg-white border border-ink/6 hover:bg-ink/2"
      onClick={() => navigate(`/requests/${request.id}`)}
      aria-label={`View ${bid.institutionName} offer at ${figure}`}
    >
      <BidderAvatar name={bid.institutionName} />
      <span className="flex-1 min-w-0">
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-bold text-ink leading-snug">{bid.institutionName}</span>
          <span className="text-[18px] font-extrabold font-display leading-none text-ink shrink-0">{figure}</span>
        </span>
        <span className="block text-[13px] text-muted mt-1">{details}</span>
      </span>
      <ChevronRight size={16} className="text-ink/25 shrink-0" aria-hidden="true" />
    </button>
  );
}

/** Bids panel for one request — receives bids from the shared bulk fetch */
function RequestBidPanel({
  request,
  bids,
  isLoading,
  maxRows,
}: {
  request:   RequestSummary;
  bids:      Bid[];
  isLoading: boolean;
  maxRows:   number;
}) {
  const navigate = useNavigate();

  const kind   = bidKind(request.productType);
  const sorted = sortBids(bids, kind);
  const yearly = yearlyFigures(sorted, kind);
  const visible = sorted.slice(0, maxRows);
  const hidden  = sorted.length - visible.length;

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map(i => (
          <div
            key={i}
            className="h-[62px] rounded-[14px] bg-ink/4 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (bids.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Clock size={28} className="text-ink/20" />
        <p className="text-[13px] font-semibold text-muted">
          Waiting for providers to bid
        </p>
        <p className="text-[12px] text-muted/70">
          Usually within 24 hours of posting
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {visible.map((bid, i) => (
        <BidRow key={bid.id} bid={bid} yearly={yearly.figures[i]} aprName={yearly.name} request={request} />
      ))}
      {hidden > 0 && (
        <button
          onClick={() => navigate(`/requests/${request.id}`)}
          className="w-full text-center text-[12px] font-semibold text-ficium hover:underline py-2"
        >
          See all {sorted.length} offers →
        </button>
      )}
    </div>
  );
}

/** Request selector tab (when user has multiple open requests) */
function RequestTab({
  request,
  bidCount,
  active,
  onClick,
}: {
  request:  RequestSummary;
  bidCount: number;
  active:   boolean;
  onClick:  () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={[
        "flex items-center gap-2 px-3.5 py-2 rounded-[12px] transition-all text-[12px] font-semibold shrink-0",
        active
          ? "bg-ficium text-white shadow-ficium"
          : "bg-ink/4 text-muted hover:bg-ink/8",
      ].join(" ")}
    >
      <span>{productLabel(request.productType)}</span>
      <span
        className={[
          "text-[10px] font-bold px-1.5 py-0.5 rounded-full",
          active
            ? "bg-white/25 text-white"
            : "bg-ink/8 text-ink/60",
        ].join(" ")}
      >
        {bidCount}
      </span>
    </button>
  );
}

// ─── main component ───────────────────────────────────────────

const MAX_VISIBLE_ROWS = 5;

export function LiveOffersSection() {
  const navigate = useNavigate();
  const { data: requests = [], isLoading: requestsLoading } = useMyRequests();

  const openRequestIds = requests.filter(r => r.status === "open").map(r => r.id);
  const { data: bidsByRequest = {}, isLoading: bidsLoading } = useMyOpenRequestBids(openRequestIds);

  const isLoading = requestsLoading || (openRequestIds.length > 0 && bidsLoading);

  // Only show open requests that have at least 1 bid (use live bulk-fetched
  // count, not the possibly-stale bidCount from the requests list query)
  const liveRequests = requests.filter(
    r => r.status === "open" && (bidsByRequest[r.id]?.length ?? 0) > 0,
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Default to first live request, or the one with the most bids
  const bestDefault = liveRequests.reduce<RequestSummary | null>((best, r) => {
    const count = bidsByRequest[r.id]?.length ?? 0;
    const bestCount = best ? (bidsByRequest[best.id]?.length ?? 0) : -1;
    return !best || count > bestCount ? r : best;
  }, null);

  const activeId     = selectedId ?? bestDefault?.id ?? null;
  const activeRequest = liveRequests.find(r => r.id === activeId) ?? liveRequests[0];

  // Loading skeleton
  if (isLoading) {
    return (
      <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5 space-y-3">
        <div className="h-4 w-32 bg-ink/6 rounded-sm animate-pulse" />
        {[1, 2, 3].map(i => (
          <div key={i} className="h-[62px] rounded-[14px] bg-ink/4 animate-pulse" />
        ))}
      </div>
    );
  }

  // No live bids at all
  if (liveRequests.length === 0) {
    // Only render something if there are open requests (bidding pending)
    const openCount = requests.filter(r => r.status === "open").length;
    if (openCount === 0) return null;

    return (
      <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <p className="text-[11px] font-bold text-muted uppercase tracking-widest mb-0.5">
              Live Offers
            </p>
            <h2 className="font-display text-[18px] font-bold text-ink">
              Waiting for providers
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-3 p-4 rounded-[14px] bg-warning-soft border border-warning-tint">
          <Clock size={18} className="text-warning-strong shrink-0" />
          <div>
            <p className="text-[13px] font-semibold text-warning-strong">
              {openCount} request{openCount > 1 ? "s" : ""} live — providers are reviewing
            </p>
            <p className="text-[11px] text-warning-strong mt-0.5">
              Bids typically arrive within 24 hours
            </p>
          </div>
        </div>
      </div>
    );
  }

  const totalBids = liveRequests.reduce((s, r) => s + (bidsByRequest[r.id]?.length ?? 0), 0);
  const activeBids = activeRequest ? (bidsByRequest[activeRequest.id] ?? []) : [];
  const activeRates = activeRequest ? rateRange(activeBids, bidKind(activeRequest.productType)) : null;

  return (
    <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5">

      {/* Header */}
      <div className="flex items-start justify-between mb-4">
        <div>
          <p className="text-[11px] font-bold text-muted uppercase tracking-widest mb-0.5">
            Marketplace
          </p>
          <h2 className="font-display text-[18px] sm:text-[20px] font-bold text-ink leading-tight">
            Live offers{" "}
            <span className="text-ficium">for you</span>
          </h2>
          <p className="text-[12px] text-muted font-medium mt-0.5 flex items-center gap-1">
            <Users size={12} />
            {totalBids} bid{totalBids !== 1 ? "s" : ""} across {liveRequests.length} request{liveRequests.length !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="text-right shrink-0 ml-4">
          {activeRates !== null && (
            <p className="text-[13px] font-extrabold font-display text-ink leading-none mb-1.5">
              {activeRates}
            </p>
          )}
          <button
            onClick={() => navigate("/requests")}
            className="text-[12px] font-semibold text-muted hover:text-ink"
          >
            View all →
          </button>
        </div>
      </div>

      {/* Request selector — only if multiple live requests */}
      {liveRequests.length > 1 && (
        <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-3 -mx-1 px-1">
          {liveRequests.map(r => (
            <RequestTab
              key={r.id}
              request={r}
              bidCount={bidsByRequest[r.id]?.length ?? 0}
              active={r.id === activeId}
              onClick={() => setSelectedId(r.id)}
            />
          ))}
        </div>
      )}

      {/* Context line for the selected request */}
      {activeRequest && (
        <p className="text-[12px] text-muted font-medium mb-3">
          {productLabel(activeRequest.productType)} · {fmtAmt(activeRequest.amount)}
        </p>
      )}

      {/* Bid rows */}
      {activeRequest && (
        <RequestBidPanel
          request={activeRequest}
          bids={activeBids}
          isLoading={false}
          maxRows={MAX_VISIBLE_ROWS}
        />
      )}
    </div>
  );
}
