/**
 * @module requests/components/FinancingSplit
 * One step for an asset bought on finance: the price, how much to finance, and
 * how much the borrower puts in. The three always balance (price = financing +
 * contribution); changing one moves the other.
 */
import { useEffect, useRef, useState } from "react";
import {
  financedPct, parseMoney, withContribution, withCost, withFinancing,
  type Limits, type Split,
} from "../lib/financingSplit";
import { homeCurrency, locale } from "@/shared/settings/home";

const fmt = (n: number) => new Intl.NumberFormat(locale()).format(n);
const QUICK_SHARES = [0, 10, 20, 30];

export function FinancingSplit({ costLabel, split, limits, currency, onChange, typicalMaxPct = 80, wanted }: {
  costLabel: string;               // e.g. "Vehicle price"
  /** What they already said they want to borrow, before there is a price. */
  wanted?: number;
  /** Above this share financed, suggest a bigger contribution (set per product in the admin site). */
  typicalMaxPct?: number;
  split: Split | null;
  limits: Limits;
  currency: string;
  onChange: (s: Split) => void;
}) {
  const costRef = useRef<HTMLInputElement>(null);
  // What the borrower last chose to put in. Kept while they retype the price, so
  // typing "8", "80", "800 000" doesn't wear their contribution down on the way.
  const wantOwn = useRef(split?.contribution ?? 0);
  // Or, coming from the page of the product, what they want to borrow: then the rest of the price is theirs.
  const wantLoan = useRef(split ? undefined : wanted);
  const set = (next: Split, chosen: boolean) => {
    if (chosen) { wantOwn.current = next.contribution; wantLoan.current = undefined; }
    onChange(next);
  };
  const priced = (cost: number) => (wantLoan.current ? withFinancing(wantLoan.current, { cost, financing: 0, contribution: 0 }, limits)
    : withCost(cost, split && { ...split, contribution: wantOwn.current }, limits));
  useEffect(() => { if (!split) setTimeout(() => costRef.current?.focus(), 100); }, [split]);

  const pct = split ? financedPct(split) : 0;
  const unit = currency === homeCurrency() ? 1_000 : 100;
  const capped = !!split && split.cost > limits.maxFinancing;

  return (
    <div className="space-y-5">
      <MoneyField id="fs-cost" label={costLabel} inputRef={costRef} currency={currency}
        value={split?.cost ?? null} placeholder={currency === homeCurrency() ? "e.g. 800,000" : "e.g. 80,000"}
        onValue={(v) => set(priced(v), false)} />
      {!split && wanted && <p className="text-[13px] text-muted -mt-3">You want to borrow {currency} {fmt(wanted)}. You can change it next.</p>}

      {split && split.cost > 0 && (
        <>
          {/* The balance, at a glance */}
          <div aria-hidden className="h-3 rounded-full overflow-hidden flex bg-ink/5">
            <div className="bg-ficium transition-all duration-300" style={{ width: `${pct}%` }} />
            <div className="bg-success-bright transition-all duration-300" style={{ width: `${100 - pct}%` }} />
          </div>

          <div>
            <MoneyField id="fs-financing" label="Financing you want" dot="bg-ficium" currency={currency}
              value={split.financing} suffix={`${pct}% of the price`}
              onValue={(v) => set(withFinancing(v, split, limits), true)} />
            <input type="range" aria-label="Financing you want" className="w-full mt-3"
              min={0} max={Math.min(split.cost, limits.maxFinancing)}
              step={Math.max(unit, Math.round(split.cost / 200 / unit) * unit)}
              value={split.financing}
              onChange={(e) => set(withFinancing(Number(e.target.value), split, limits), true)} />
          </div>

          <div>
            <MoneyField id="fs-own" label="Your own contribution" dot="bg-success-bright" currency={currency}
              value={split.contribution} suffix={split.contribution === 0 ? "Nothing out of pocket" : undefined}
              onValue={(v) => set(withContribution(v, split, limits), true)} />
            <div className="flex gap-2 mt-2" role="group" aria-label="Quick contribution">
              {QUICK_SHARES.map((share) => {
                const amount = Math.round((split.cost * share) / 100);
                const active = split.contribution === amount;
                return (
                  <button key={share} type="button"
                    onClick={() => set(withContribution(amount, split, limits), true)}
                    className={["flex-1 py-2 rounded-xl border text-[12px] font-semibold transition-colors",
                      active ? "border-success-bright bg-success-soft text-success-strong" : "border-ink/10 bg-white text-muted hover:border-ink/25",
                    ].join(" ")}>
                    {share === 0 ? "None" : `${share}%`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* What it adds up to, in words */}
          <p className="text-[13px] text-ink bg-surface border border-ink/8 rounded-xl px-4 py-3 leading-relaxed">
            Price <b>{currency} {fmt(split.cost)}</b> = financing <b>{currency} {fmt(split.financing)}</b> + you <b>{currency} {fmt(split.contribution)}</b>
          </p>

          {capped && (
            <p className="text-[12px] text-warning-strong bg-warning-soft border border-warning-line rounded-xl px-4 py-2.5">
              The most providers finance here is {currency} {fmt(limits.maxFinancing)}, so you'd put in at least {currency} {fmt(split.cost - limits.maxFinancing)}.
            </p>
          )}
          {!capped && pct > typicalMaxPct && (
            <p className="text-[12px] text-muted">
              Many banks finance up to {typicalMaxPct}% of the price. Putting in more of your own usually brings better offers.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function MoneyField({ id, label, currency, value, placeholder, suffix, dot, onValue, inputRef }: {
  id: string; label: string; currency: string; value: number | null; placeholder?: string; suffix?: string; dot?: string;
  onValue: (v: number) => void; inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  // While typing, keep the text as typed; show it formatted otherwise.
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : fmt(value));
  return (
    <div>
      <label htmlFor={id} className="flex items-center gap-2 text-[13px] font-semibold text-ink mb-1.5">
        {dot && <span className={`w-2.5 h-2.5 rounded-full ${dot}`} />}{label}
      </label>
      <div className="flex items-center bg-surface border border-ink/10 rounded-xl px-4 focus-within:border-ficium focus-within:ring-2 focus-within:ring-ficium/10 transition-all">
        <span className="text-[14px] font-semibold text-muted mr-2">{currency}</span>
        <input id={id} ref={inputRef} type="text" inputMode="numeric" autoComplete="off"
          value={shown} placeholder={placeholder}
          onChange={(e) => { setText(e.target.value); onValue(parseMoney(e.target.value)); }}
          onBlur={() => setText(null)}
          className="flex-1 min-w-0 bg-transparent py-3.5 text-[18px] font-bold text-ink placeholder:text-muted/40 placeholder:font-normal outline-hidden" />
      </div>
      {suffix && <p className="text-[11px] text-muted mt-1">{suffix}</p>}
    </div>
  );
}
