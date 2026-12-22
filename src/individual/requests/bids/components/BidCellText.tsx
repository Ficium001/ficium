import type { BidCell } from "../lib/bidFacts";

/** One answer in a comparison: the figure, any detail, then the row's own lowest or highest mark. */
export function BidCellText({ cell }: { cell: BidCell }) {
  if (cell.blank) return <div className="text-[13px] text-muted leading-snug">{cell.main}</div>;
  return (
    <>
      {cell.main && <div className="font-display text-[17px] font-bold text-ink leading-tight tabular-nums">{cell.main}</div>}
      {cell.lines.map((line, i) => (
        <div key={i} className={["leading-snug mt-0.5 break-words", cell.main ? "text-[12px] text-muted" : "text-[13px] text-ink"].join(" ")}>{line}</div>
      ))}
      {cell.flag && (
        <div className="inline-block mt-1.5 px-2 py-0.5 rounded-pill bg-ink/6 text-[12px] font-semibold text-ink">{cell.flag}</div>
      )}
    </>
  );
}
