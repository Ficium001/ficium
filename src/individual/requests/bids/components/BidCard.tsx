import { Button, Card } from "@/shared/ui";
import type { Bid } from "@/individual/requests/api/requests";
import type { BidRow } from "../lib/bidFacts";
import { Bidder } from "./Bidder";
import { BidCellText } from "./BidCellText";

/** One offer on its own: the same rows as the comparison, with room for long conditions. */
export function BidCard({ bid, rows, index, ended, onAccept }: {
  bid: Bid;
  rows: BidRow[];
  /** This bid's place in each row's cells. */
  index: number;
  /** The offer's own date to accept has passed. */
  ended: boolean;
  onAccept?: (bid: Bid) => void;
}) {
  return (
    <Card padded={false} className="p-5">
      <Bidder bid={bid} />
      <dl className="grid grid-cols-2 gap-x-5 gap-y-4 mt-4 pt-4 border-t border-ink/6">
        {rows.map((row) => (
          <div key={row.key} className={row.cells.some((c) => !c.blank && c.main === null) ? "col-span-2" : ""}>
            <dt className="text-[13px] font-semibold text-muted mb-0.5">{row.label}</dt>
            <dd><BidCellText cell={row.cells[index]} /></dd>
          </div>
        ))}
      </dl>
      {onAccept && (ended ? <div className="mt-5 text-[14px] font-semibold text-muted">This offer has ended</div> : (
        <Button fullWidth className="mt-5" onClick={() => onAccept(bid)} aria-label={`Accept the offer from ${bid.institutionName}`}>
          Accept
        </Button>
      ))}
    </Card>
  );
}
