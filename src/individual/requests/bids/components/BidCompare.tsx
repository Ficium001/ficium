import { Button } from "@/shared/ui";
import type { Bid } from "@/individual/requests/api/requests";
import type { BidRow } from "../lib/bidFacts";
import { Bidder } from "./Bidder";
import { BidCellText } from "./BidCellText";

/** Narrowest a column gets: two always fit the screen, and a third shows its edge, so people know to swipe. */
const COLUMN = "clamp(140px, 42vw, 152px)";

/** Offers side by side, one column per bank. Each row's name sits above its figures to leave them the full width. */
export function BidCompare({ bids, rows, ended, onAccept }: {
  bids: Bid[];
  rows: BidRow[];
  /** The offer's own date to accept has passed. */
  ended: (bid: Bid) => boolean;
  /** Left out once bidding has closed. */
  onAccept?: (bid: Bid) => void;
}) {
  const column = "px-3.5 text-left border-l border-ink/6 first:border-l-0";
  return (
    <>
      {bids.length > 2 && (
        <p className={["text-[13px] text-muted mb-2", bids.length <= 4 ? "sm:hidden" : ""].join(" ")}>
          Swipe sideways to see all {bids.length} offers.
        </p>
      )}
      <div role="region" aria-label="Offers side by side" tabIndex={0}
        className="overflow-x-auto rounded-[22px] border border-ink/8 bg-white shadow-xs">
        <table className="w-full table-fixed border-collapse" style={{ minWidth: `calc(${bids.length} * ${COLUMN})` }}>
          <thead>
            <tr>
              {bids.map((b) => <th key={b.id} scope="col" className={`${column} align-top pt-4 pb-3.5`}><Bidder bid={b} /></th>)}
            </tr>
          </thead>
          {rows.map((row) => (
            <tbody key={row.key}>
              <tr>
                <th scope="rowgroup" colSpan={bids.length} className="px-3.5 py-1.5 text-left bg-ink/3">
                  <span className="sticky left-3.5 inline-block text-[13px] font-semibold text-muted">{row.label}</span>
                </th>
              </tr>
              <tr>
                {row.cells.map((c, i) => <td key={bids[i].id} className={`${column} align-top py-3`}><BidCellText cell={c} /></td>)}
              </tr>
            </tbody>
          ))}
          {onAccept && (
            <tbody className="border-t border-ink/6">
              <tr>
                {bids.map((b) => (
                  <td key={b.id} className={`${column} align-bottom py-3.5`}>
                    <div className="text-[12px] text-muted leading-snug mb-1.5 break-words">{b.institutionName}</div>
                    {ended(b) ? <div className="py-2 text-[13px] font-semibold text-muted">Ended</div> : (
                      <Button size="sm" fullWidth onClick={() => onAccept(b)} aria-label={`Accept the offer from ${b.institutionName}`}>
                        Accept
                      </Button>
                    )}
                  </td>
                ))}
              </tr>
            </tbody>
          )}
        </table>
      </div>
    </>
  );
}
