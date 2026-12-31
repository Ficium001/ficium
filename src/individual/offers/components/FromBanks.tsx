/** What banks replied: each request that is still going and where it stands, up to the finished loan, deposit or investment. */
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { usePortfolio } from "@/individual/money/portfolio/hooks/usePortfolio";
import type { Facility } from "@/individual/money/portfolio/types";
import type { RequestSummary } from "@/individual/requests/api/requests";
import { formatAmount, formatProductType } from "@/shared/lib/format";
import { whereItIs } from "@/shared/ui/StepsBar";

/** Offers the client can accept now. */
export const toChoose = (requests: RequestSummary[]): number => requests.reduce((n, r) => n + (r.status === "open" ? r.bidCount : 0), 0);

/** Not over: out with the banks, or accepted. */
export const isGoing = (r: RequestSummary): boolean => r.status === "open" || r.status === "awaiting_consent" || r.status === "accepted";

/** In words, and the page that shows it. `now`: there is something to read or do. */
function standing(r: RequestSummary, deal?: Facility): { text: string; to: string; now?: true } {
  const page = `/requests/${r.id}`, bank = deal?.institutionName ?? "The bank";
  if (r.status === "awaiting_consent") return { text: "Waiting for your partner to agree", to: page };
  if (r.status === "open") return r.bidCount > 0
    ? { text: r.bidCount === 1 ? "1 offer to read" : `${r.bidCount} offers to compare`, to: `${page}?tab=bids`, now: true }
    : { text: "Waiting for banks to reply", to: page };
  if (deal?.status === "completed") return { text: `Completed with ${bank}`, to: "/money", now: true };
  if (deal?.status === "active" && deal.stages.length > 0) {
    const { at, now } = whereItIs(deal.stages.map((s) => ({ ...s, dueAt: s.slaDueAt })), false);
    return { text: `${bank}. ${at}: ${now}`, to: `${page}?tab=progress`, now: true };
  }
  return { text: "You accepted an offer. See where it stands", to: `${page}?tab=progress`, now: true };
}

export function FromBanks({ requests }: { requests: RequestSummary[] }) {
  const going = requests.filter(isGoing);
  const deals = usePortfolio(going.some((r) => r.status === "accepted"));
  const all = requests.length > 0 && <Link to="/requests" className="self-center min-h-11 inline-flex items-center text-[14px] font-semibold text-ficium no-underline hover:underline">All my requests</Link>;

  if (going.length === 0) return (
    <>
      <div className="bg-white border border-line rounded-2xl p-6 text-center">
        <p className="text-[15px] font-semibold text-ink">Nothing from banks right now</p>
        <p className="text-[14px] text-muted mt-1 leading-normal">When you ask for a loan, a deposit or an investment, the banks' own offers come here.</p>
        <Link to="/requests/new" className="mt-4 inline-flex items-center min-h-11 px-5 rounded-pill bg-ficium text-white text-[14px] font-semibold no-underline hover:bg-ficium-deep">Ask for something</Link>
      </div>
      {all}
    </>
  );
  return (
    <>
      <ul className="bg-white border border-line rounded-2xl divide-y divide-line">
        {going.map((r) => {
          const s = standing(r, deals.data?.find((d) => d.requestId === r.id));
          return (
            <li key={r.id}>
              <Link to={s.to} className="flex items-center gap-3 px-4 py-4 no-underline">
                <span className="flex-1 min-w-0">
                  <span className="block text-[16px] font-semibold text-ink">{formatProductType(r.productType)}, {formatAmount(r.amount, r.currency)}</span>
                  <span className={`block mt-0.5 text-[14px] leading-normal ${s.now ? "font-semibold text-ficium" : "text-muted"}`}>{s.text}</span>
                </span>
                <ChevronRight size={18} aria-hidden className="text-muted shrink-0" />
              </Link>
            </li>
          );
        })}
      </ul>
      {all}
    </>
  );
}
