import { useState } from "react";
import { CurrencySelect } from "./AmountField";

/** Which currency the client is paid in, asked beside a loan's amount: it decides what they can borrow in. Most are paid at home, so it starts as one line. */
export function PaidIn({ value, home, currencies, only, onChange }: {
  value: string; home: string; currencies: string[]; /** They can borrow in no other. */ only: boolean; onChange: (c: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (currencies.length < 2) return null;
  if (!open && value === home) return (
    <button type="button" onClick={() => setOpen(true)} className="mt-4 min-h-11 text-left text-[14px] font-semibold text-ficium">
      Paid in another currency?{only && " You can borrow in it."}
    </button>
  );
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <span className="text-[14px] text-ink">I am paid in</span>
      <CurrencySelect label="I am paid in" value={value} currencies={currencies} onChange={onChange} />
    </div>
  );
}
