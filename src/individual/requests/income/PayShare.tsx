/**
 * What part of the pay goes to loans with this one, and the sum behind it. `limit`: the most of the pay they may take, in
 * percent. With one, it is on the page of a product, and what the client earns and repays isn't written out.
 */
import { formatHome } from "@/shared/lib/format";
import { shareWith, type Ask } from "./income";

export function PayShare({ ask, income, repayments, ratePct, limit }: { ask: Ask; income: number; repayments: number; ratePct: number; limit?: number }) {
  const s = shareWith(ask, income, repayments, ratePct);
  if (!s) return null;
  const over = !!limit && s.percent > limit;
  return (
    <div className="rounded-2xl bg-white border border-line p-4" aria-live="polite">
      <p className="flex items-baseline justify-between gap-3 text-[14px] text-ink">
        Share of your pay for loans <strong className="font-display text-[22px]">{s.percent}%</strong>
      </p>
      <div aria-hidden className="relative h-2 mt-2">
        <div className="h-full rounded-full bg-ink/8 overflow-hidden"><div className={`h-full rounded-full ${over ? "bg-warning" : "bg-ficium"}`} style={{ width: `${Math.min(s.percent, 100)}%` }} /></div>
        {limit && <span className="absolute -inset-y-1 w-0.5 rounded-full bg-ink" style={{ left: `${limit}%` }} />}
      </div>
      {limit && <p className="text-[14px] font-semibold text-ink mt-2.5">{over ? `More than ${limit}% of your pay` : `Within ${limit}% of your pay`}</p>}
      <p className="text-[13px] text-muted mt-2 leading-relaxed">
        {limit ? `About ${formatHome(s.monthly)} a month for this loan${repayments > 0 ? ", on top of what you repay now" : ""}.` : <>{repayments > 0 ? `${formatHome(repayments)} now and about ${formatHome(s.monthly)} for this loan` : `About ${formatHome(s.monthly)} a month for this loan`}, out of {formatHome(income)}.</>} We used {ratePct}% as an example rate.
      </p>
    </div>
  );
}
