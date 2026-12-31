/**
 * Before asking for a loan: what part of their pay it would take, for an amount and a time the client can change. Both go into
 * the request. No limits of the form here, and nothing is refused: a bank decides, and may lend more or less.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { LoadError } from "@/shared/ui";
import { formatTerm } from "@/shared/lib/format";
import { homeSign, locale } from "@/shared/settings/home";
import type { CatalogProduct } from "../catalog/types";
import { exampleRate, payCheck, repaidNow, useIncome } from "./income";
import { PayShare } from "./PayShare";

export interface Wanted { amount: number | null; termMonths: number }

export function FitsPay({ product: p, wanted, onChange }: { product: CatalogProduct; wanted: Wanted; onChange: (w: Wanted) => void }) {
  const income = useIncome(true);
  const [typed, setTyped] = useState<string | null>(null);
  const mine = income.data;
  const check = wanted.amount ? payCheck(p, wanted.amount, wanted.termMonths, mine) : null;

  return (
    <section aria-labelledby="fits-pay" className="mt-4 rounded-2xl bg-white border border-line p-4 space-y-4">
      <h2 id="fits-pay" className="text-[15px] font-semibold text-ink">How it compares with your pay</h2>
      <div>
        <label htmlFor="fits-amount" className="block text-[13px] text-muted mb-1.5">How much you want to borrow</label>
        <div className="relative">
          <span aria-hidden className="absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">{homeSign()}</span>
          <input id="fits-amount" inputMode="numeric" autoComplete="off" value={typed ?? wanted.amount?.toLocaleString(locale()) ?? ""}
            onChange={(e) => {
              const n = Number(e.target.value.replace(/\D/g, "").slice(0, 11));
              setTyped(n ? n.toLocaleString(locale()) : "");
              onChange({ ...wanted, amount: n || null });
            }}
            onBlur={() => { setTyped(null); if (wanted.amount) onChange({ ...wanted, amount: Math.min(p.maxAmount, Math.max(p.minAmount, wanted.amount)) }); }}
            className="w-full min-h-12 rounded-xl border border-ink/15 bg-white pl-11 pr-4 text-[16px] font-semibold text-ink outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/15" />
        </div>
      </div>
      <div>
        <label htmlFor="fits-term" className="flex items-baseline justify-between text-[13px] text-muted mb-1.5">Over <strong className="text-[15px] text-ink">{formatTerm(wanted.termMonths)}</strong></label>
        <input id="fits-term" type="range" min={p.minTerm} max={p.maxTerm} step={p.minTerm <= 6 ? 3 : 12} value={wanted.termMonths} aria-valuetext={formatTerm(wanted.termMonths)}
          onChange={(e) => onChange({ ...wanted, termMonths: Number(e.target.value) })} className="w-full min-h-6" />
      </div>
      {check && mine && <>
        <PayShare ask={{ productType: p.productType, amount: wanted.amount!, termMonths: wanted.termMonths }} income={Math.round(mine.income!)} repayments={repaidNow(mine.loans)}
          ratePct={exampleRate(p)} limit={check.limit} />
        {!check.fits && <p className="text-[14px] text-ink leading-normal">Borrowing less, or over a longer time, takes less each month. A longer loan costs more in total.</p>}
      </>}
      <LoadError what="Your pay" of={[income]} />
      {mine && <p className="text-[13px] text-muted leading-relaxed">
        {!mine.income ? "Add what you earn and repay each month to see what part of your pay this takes."
          : check ? "An example, not a decision: each bank has its own limit, and checks your credit record too."
          : "Say how much, and see what part of your pay it takes."}{" "}
        <Link to="/profile/pay" className="min-h-11 inline-flex items-center font-semibold text-ficium no-underline hover:underline">{mine.income ? "Change my pay" : "Add my pay"}</Link>
      </p>}
    </section>
  );
}
