import { useState } from "react";
import { formatAmount } from "@/shared/lib/format";
import { locale } from "@/shared/settings/home";

const box = "bg-surface border border-ink/10 rounded-xl py-3 text-[16px] font-bold text-ink outline-hidden focus:border-ficium transition-colors";

export function CurrencySelect({ value, currencies, label = "Currency", onChange }: { value: string; currencies: string[]; label?: string; onChange: (c: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${box} shrink-0 px-3`}>
      {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  );
}

/** How much, and in which currency. The box keeps what is typed; the limits apply when the client leaves it. */
export function AmountField({ value, currency, currencies, min, max, onAmount, onCurrency }: {
  value: number; currency: string; currencies: string[]; min: number; max: number;
  onAmount: (n: number) => void; onCurrency: (c: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const within = (n: number) => Math.min(max, Math.max(min, n || 0));
  return (
    <div className="space-y-4">
      <div className="text-[32px] font-display font-extrabold text-ficium">{formatAmount(value, currency)}</div>
      <div className="flex gap-2">
        {currencies.length > 1 ? (
          <CurrencySelect value={currency} currencies={currencies} onChange={(c) => { setTyped(null); onCurrency(c); }} />
        ) : <span className={`${box} shrink-0 px-4`}>{currency}</span>}
        <input type="text" inputMode="numeric" aria-label="Amount" value={typed ?? value.toLocaleString(locale())}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, "").slice(0, 12);
            setTyped(digits && Number(digits).toLocaleString(locale()));
            if (Number(digits) >= min && Number(digits) <= max) onAmount(Number(digits));
          }}
          onBlur={() => { if (typed !== null) { onAmount(within(Number(typed.replace(/\D/g, "")))); setTyped(null); } }}
          className={`${box} flex-1 min-w-0 px-4`} />
      </div>
      <input type="range" aria-label="Amount slider" min={min} max={max} step={min || 1} value={value}
        onChange={(e) => { setTyped(null); onAmount(Number(e.target.value)); }} className="w-full" />
      <div className="flex justify-between text-[13px] text-muted">
        <span>{formatAmount(min, currency)}</span><span>{formatAmount(max, currency)}</span>
      </div>
    </div>
  );
}
