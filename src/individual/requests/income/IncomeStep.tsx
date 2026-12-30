/**
 * Before a loan request: is what you told us in your profile still right? Income and debts, in one place.
 * A client who skipped that part of onboarding fills it in here; it goes into the same profile.
 */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui";
import { formatAmount, formatHome } from "@/shared/lib/format";
import { payCurrencies, rateOf, type Rates } from "../lib/currency";
import { LOANS, shareWith, useSaveIncome, WORK, type Ask, type Debt, type Income } from "./income";
import { homeCurrency, homeSign, locale } from "@/shared/settings/home";

const sum = (loans: Debt[]) => Math.round(loans.reduce((t, l) => t + Number(l.monthly_repayment ?? 0), 0));
const digits = (s: string) => s.replace(/[^\d]/g, "").slice(0, 9);
const shown = (s: string) => (s ? Number(s).toLocaleString(locale()) : "");
const field = "w-full min-h-12 rounded-xl border border-ink/15 bg-white text-[16px] font-semibold text-ink outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/15";

const PAY: Record<string, [label: string, hint: string]> = {
  retired: ["Monthly pension", "Before deductions"],
  self_employed: ["What you earn a month", "On average, before tax"],
  business_owner: ["What you earn a month", "On average, before tax"],
  freelance: ["What you earn a month", "On average, before tax"],
};

/** `pay`: the amount can be in another currency than rupees. */
function Rupees({ id, label, hint, value, onChange, pay }: {
  id: string; label: string; hint?: string; value: string; onChange: (v: string) => void;
  pay?: { currency: string; currencies: string[]; onCurrency: (c: string) => void };
}) {
  const choose = !!pay && pay.currencies.length > 1;
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-semibold text-ink mb-1.5">{label}</label>
      <div className={choose ? "flex gap-2" : "relative"}>
        {choose ? (
          <select aria-label="Paid in" value={pay.currency} onChange={(e) => pay.onCurrency(e.target.value)} className={`${field} w-auto! shrink-0 px-3`}>
            {pay.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        ) : <span aria-hidden className="absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">{homeSign()}</span>}
        <input id={id} inputMode="numeric" autoComplete="off" value={shown(value)} onChange={(e) => onChange(digits(e.target.value))}
          aria-describedby={hint ? `${id}-hint` : undefined} className={`${field} ${choose ? "min-w-0 px-4" : "pl-11 pr-4"}`} />
      </div>
      {hint && <p id={`${id}-hint`} className="text-[13px] text-muted mt-1.5">{hint}</p>}
    </div>
  );
}

function Share({ ask, income, repayments, ratePct }: { ask: Ask; income: number; repayments: number; ratePct: number }) {
  const s = shareWith(ask, income, repayments, ratePct);
  if (!s) return null;
  return (
    <div className="rounded-2xl bg-white border border-line p-4" aria-live="polite">
      <p className="flex items-baseline justify-between gap-3 text-[14px] text-ink">
        Share of your pay for loans <strong className="font-display text-[22px]">{s.percent}%</strong>
      </p>
      <div aria-hidden className="h-2 rounded-full bg-ink/8 mt-2 overflow-hidden"><div className="h-full rounded-full bg-ficium" style={{ width: `${Math.min(s.percent, 100)}%` }} /></div>
      <p className="text-[13px] text-muted mt-2 leading-relaxed">
        {repayments > 0 ? `${formatHome(repayments)} now and about ${formatHome(s.monthly)} for this loan` : `About ${formatHome(s.monthly)} a month for this loan`}, out of {formatHome(income)}. We used {ratePct}% as an example rate.
      </p>
    </div>
  );
}

interface Draft { key: number; type: string; bank: string; left: string; monthly: string; months: number | null }
let nextKey = 0;
const draft = (l?: Debt): Draft => ({
  key: nextKey++, type: l?.loan_type ?? "", bank: l?.bank_name ?? "", months: l?.remaining_months ?? null,
  left: l?.outstanding_amount == null ? "" : String(Math.round(l.outstanding_amount)),
  monthly: l?.monthly_repayment == null ? "" : String(Math.round(l.monthly_repayment)),
});

function DebtCard({ n, d, onChange, onRemove }: { n: number; d: Draft; onChange: (d: Draft) => void; onRemove: () => void }) {
  const id = `debt-${d.key}`;
  return (
    <fieldset className="rounded-2xl bg-white border border-line p-4 space-y-4">
      <legend className="sr-only">Debt {n}</legend>
      <div className="flex items-center gap-2">
        <select aria-label={`Debt ${n}: type`} value={d.type} onChange={(e) => onChange({ ...d, type: e.target.value })} className={`${field} px-3`}>
          <option value="" disabled>Type of loan</option>
          {Object.entries(LOANS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="button" onClick={onRemove} aria-label={`Remove debt ${n}`} className="w-11 h-11 shrink-0 grid place-items-center rounded-xl text-muted hover:text-danger-strong"><Trash2 size={18} aria-hidden /></button>
      </div>
      <div>
        <label htmlFor={`${id}-bank`} className="block text-[13px] font-semibold text-ink mb-1.5">Bank or lender</label>
        <input id={`${id}-bank`} value={d.bank} maxLength={100} autoComplete="off" onChange={(e) => onChange({ ...d, bank: e.target.value })} className={`${field} px-4`} />
      </div>
      <Rupees id={`${id}-monthly`} label="You repay each month" value={d.monthly} onChange={(monthly) => onChange({ ...d, monthly })} />
      <Rupees id={`${id}-left`} label="Left to pay" value={d.left} onChange={(left) => onChange({ ...d, left })} />
    </fieldset>
  );
}

function Form({ saved, ask, ratePct, fx, paidIn, onDone }: { saved: Income; ask: Ask; ratePct: number; fx?: Rates; paidIn: string; onDone: () => void }) {
  const save = useSaveIncome();
  const [work, setWork] = useState(saved.work ?? "");
  const [income, setIncome] = useState(saved.income_amount && paidIn === saved.income_currency ? String(Math.round(saved.income_amount)) : "");
  const [currency, setCurrency] = useState(paidIn);
  const [years, setYears] = useState(saved.years == null ? "" : String(saved.years));
  const [debts, setDebts] = useState(() => saved.loans.map(draft));
  // "None" is an answer. Somebody we never asked has to give it.
  const [owes, setOwes] = useState<boolean | null>(saved.loans.length ? true : saved.income ? false : null);
  const choices = ["employed", "self_employed", "retired", ...(saved.work && !["employed", "self_employed", "retired"].includes(saved.work) ? [saved.work] : [])];
  const asksYears = work !== "retired";
  const listed = owes ? debts : [];
  const complete = listed.every((d) => d.type && d.bank.trim() && d.monthly !== "" && d.left !== "");
  const ready = !!work && Number(income) > 0 && owes !== null && (!owes || debts.length > 0) && complete && (!asksYears || years === "" || Number(years) <= 80);
  const [payLabel, payHint] = PAY[work] ?? ["Monthly pay, before deductions", ""];

  return (
    <form className="space-y-5" onSubmit={(e) => {
      e.preventDefault();
      save.mutate({
        work, income: Number(income), currency, years: asksYears && years !== "" ? Number(years) : null,
        loans: listed.map((d) => ({ loanType: d.type, bankName: d.bank.trim(), outstandingAmount: Number(d.left), monthlyRepayment: Number(d.monthly), ...(d.months != null && { remainingMonths: d.months }) })),
      }, { onSuccess: onDone });
    }}>
      <div>
        <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink leading-tight">{saved.income ? "What changed?" : "What do you earn and owe?"}</h2>
        <p className="text-[14px] text-muted mt-1.5">{saved.income ? "We update your profile too." : "Banks need this to make you a real offer. We keep it in your profile, and next time you just confirm it."}</p>
      </div>
      <fieldset>
        <legend className="text-[13px] font-semibold text-ink mb-1.5">How you earn</legend>
        <div className="flex flex-wrap gap-2">
          {choices.map((w) => (
            <label key={w} className={["flex-auto min-w-22 min-h-12 px-3 whitespace-nowrap grid place-items-center rounded-xl border text-[14px] font-semibold cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-ficium",
              work === w ? "border-ficium bg-ficium/5 text-ficium" : "border-ink/15 bg-white text-ink"].join(" ")}>
              <input type="radio" name="work" className="sr-only" checked={work === w} onChange={() => setWork(w)} />{WORK[w] ?? w}
            </label>
          ))}
        </div>
      </fieldset>
      <Rupees id="income-pay" label={payLabel} hint={payHint || undefined} value={income} onChange={setIncome}
        pay={{ currency, currencies: payCurrencies(fx, paidIn), onCurrency: setCurrency }} />
      {asksYears && (
        <div>
          <label htmlFor="income-years" className="block text-[13px] font-semibold text-ink mb-1.5">Years in this work <span className="font-normal text-muted">(optional)</span></label>
          <input id="income-years" inputMode="decimal" autoComplete="off" value={years} className={`${field} px-4`}
            onChange={(e) => setYears(e.target.value.replace(",", ".").replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 4))} />
        </div>
      )}
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-semibold text-ink mb-1.5">Loans and cards you repay now</legend>
        <div className="flex gap-2">
          {([[false, "None"], [true, "I have some"]] as const).map(([v, label]) => (
            <label key={label} className={["flex-1 min-h-12 px-3 grid place-items-center rounded-xl border text-[14px] font-semibold cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-ficium",
              owes === v ? "border-ficium bg-ficium/5 text-ficium" : "border-ink/15 bg-white text-ink"].join(" ")}>
              <input type="radio" name="owes" className="sr-only" checked={owes === v} onChange={() => { setOwes(v); if (v && !debts.length) setDebts([draft()]); }} />{label}
            </label>
          ))}
        </div>
        {listed.map((d, i) => (
          <DebtCard key={d.key} n={i + 1} d={d} onChange={(next) => setDebts((all) => all.map((x) => (x.key === d.key ? next : x)))}
            onRemove={() => { const rest = debts.filter((x) => x.key !== d.key); setDebts(rest); if (!rest.length) setOwes(false); }} />
        ))}
        {owes && (
          <button type="button" onClick={() => setDebts((all) => [...all, draft()])} className="w-full min-h-12 flex items-center justify-center gap-2 rounded-xl border border-ink/15 text-[14px] font-semibold text-ink">
            <Plus size={16} aria-hidden /> Add another
          </button>
        )}
      </fieldset>
      <Share ask={ask} income={currency === homeCurrency() || fx?.[currency] ? Math.round(Number(income) * rateOf(currency, fx)) : 0} repayments={listed.reduce((t, d) => t + Number(d.monthly), 0)} ratePct={ratePct} />
      {save.isError && <p role="alert" className="text-[14px] text-danger-strong">{save.error.message}</p>}
      <Button type="submit" className="w-full" disabled={!ready || save.isPending}>{save.isPending ? "Saving…" : "Continue"}</Button>
    </form>
  );
}

const pay = (s: Income) => (s.income_currency === homeCurrency() ? formatHome(Math.round(s.income!)) : formatAmount(Math.round(s.income_amount!), s.income_currency));

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="py-3 border-b border-line last:border-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="text-[16px] font-semibold text-ink">{value}{note && <span className="block text-[13px] font-normal text-muted">{note}</span>}</dd>
    </div>
  );
}

/** `editing`: straight to the form, for a client who wants to change something. `paidIn`: what they said on the way here. */
export function IncomeStep({ saved, ask, ratePct, fx, paidIn = saved.income_currency, editing = false, onDone }: {
  saved: Income; ask: Ask; ratePct: number; fx?: Rates; paidIn?: string; editing?: boolean; onDone: () => void;
}) {
  const save = useSaveIncome();
  const known = !!saved.work && !!saved.income;
  const monthly = sum(saved.loans);
  const [form, setForm] = useState(editing || !known || paidIn !== saved.income_currency);
  if (form) return <Form saved={saved} ask={ask} ratePct={ratePct} fx={fx} paidIn={paidIn} onDone={onDone} />;
  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink leading-tight">Is this still right?</h2>
        <p className="text-[14px] text-muted mt-1.5">Banks price your offer on it. {saved.confirmed_at
          ? `You last confirmed it on ${new Date(saved.confirmed_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.` : "It comes from your profile."}</p>
      </div>
      <dl className="rounded-2xl bg-white border border-line px-4">
        <Row label="How you earn" value={WORK[saved.work!] ?? saved.work!} />
        <Row label={saved.work === "retired" ? "Pension before deductions" : "Pay before deductions"} value={`${pay(saved)} a month`}
          note={saved.income_currency !== homeCurrency() ? `About ${formatHome(Math.round(saved.income!))}` : undefined} />
        {saved.work !== "retired" && saved.years != null && <Row label="Time in this work" value={saved.years < 1 ? "Less than a year" : `About ${saved.years} ${saved.years === 1 ? "year" : "years"}`} />}
        {saved.loans.map((l, i) => (
          <Row key={i} label={[LOANS[l.loan_type ?? ""] ?? "Loan", l.bank_name].filter(Boolean).join(", ")} value={`${formatHome(Math.round(l.monthly_repayment ?? 0))} a month`}
            note={l.outstanding_amount != null ? `${formatHome(Math.round(l.outstanding_amount))} left to pay` : undefined} />
        ))}
        {saved.loans.length !== 1 && <Row label="You repay in total" value={monthly > 0 ? `${formatHome(monthly)} a month` : "Nothing, no loans or cards"} />}
      </dl>
      {save.isError && <p role="alert" className="text-[14px] text-danger-strong">{save.error.message}</p>}
      <div className="flex flex-col gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate({ work: saved.work!, income: saved.income_amount!, currency: saved.income_currency, years: saved.years }, { onSuccess: onDone })}>
          {save.isPending ? "One moment…" : "Yes, still right"}
        </Button>
        <Button variant="secondary" disabled={save.isPending} onClick={() => setForm(true)}>Something changed</Button>
      </div>
    </div>
  );
}
