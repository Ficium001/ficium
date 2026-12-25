/** Before a loan request: what do you earn? Asked once; after three months the client only confirms it. */
import { useState } from "react";
import { Button } from "@/shared/ui";
import { formatMUR } from "@/shared/lib/format";
import { shareWith, useSaveIncome, WORK, type Ask, type Income, type IncomeInput } from "./income";

const digits = (s: string) => s.replace(/[^\d]/g, "").slice(0, 9);
const shown = (s: string) => (s ? Number(s).toLocaleString("en-MU") : "");
const field = "w-full min-h-12 rounded-xl border border-ink/15 bg-white text-[16px] font-semibold text-ink outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/15";

const PAY: Record<string, [label: string, hint: string]> = {
  retired: ["Monthly pension", "Before deductions"],
  self_employed: ["What you earn a month", "On average, before tax"],
  business_owner: ["What you earn a month", "On average, before tax"],
  freelance: ["What you earn a month", "On average, before tax"],
};

function Rupees({ id, label, hint, value, onChange }: { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-semibold text-ink mb-1.5">{label}</label>
      <div className="relative">
        <span aria-hidden className="absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">Rs</span>
        <input id={id} inputMode="numeric" autoComplete="off" value={shown(value)} onChange={(e) => onChange(digits(e.target.value))}
          aria-describedby={hint ? `${id}-hint` : undefined} className={`${field} pl-11 pr-4`} />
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
        {repayments > 0 ? `${formatMUR(repayments)} now and about ${formatMUR(s.monthly)} for this loan` : `About ${formatMUR(s.monthly)} a month for this loan`}, out of {formatMUR(income)}. We used {ratePct}% as an example rate.
      </p>
    </div>
  );
}

function Form({ saved, ask, ratePct, onDone }: { saved: Income; ask: Ask; ratePct: number; onDone: () => void }) {
  const save = useSaveIncome();
  const [work, setWork] = useState(saved.work ?? "");
  const [income, setIncome] = useState(saved.income ? String(Math.round(saved.income)) : "");
  const [years, setYears] = useState(saved.years == null ? "" : String(saved.years));
  const [repay, setRepay] = useState(saved.confirmed_at || saved.repayments > 0 ? String(Math.round(saved.repayments)) : "");
  const choices = ["employed", "self_employed", "retired", ...(saved.work && !["employed", "self_employed", "retired"].includes(saved.work) ? [saved.work] : [])];
  const asksYears = work !== "retired";
  const tooLow = repay !== "" && Number(repay) < Math.round(saved.listed);
  const ready = !!work && Number(income) > 0 && repay !== "" && !tooLow && (!asksYears || (years !== "" && Number(years) <= 70));
  const [payLabel, payHint] = PAY[work] ?? ["Monthly pay, before deductions", ""];

  return (
    <form className="space-y-5" onSubmit={(e) => {
      e.preventDefault();
      const input: IncomeInput = { work, income: Number(income), years: asksYears ? Number(years) : null, repayments: Math.max(Number(repay), saved.listed) };
      save.mutate(input, { onSuccess: onDone });
    }}>
      <div>
        <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink leading-tight">What do you earn?</h2>
        <p className="text-[14px] text-muted mt-1.5">Banks need this to make you a real offer. Next time, you just confirm it.</p>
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
      <Rupees id="income-pay" label={payLabel} hint={payHint || undefined} value={income} onChange={setIncome} />
      {asksYears && (
        <div>
          <label htmlFor="income-years" className="block text-[13px] font-semibold text-ink mb-1.5">Time in this job</label>
          <div className="relative">
            <input id="income-years" inputMode="decimal" autoComplete="off" value={years} className={`${field} pl-4 pr-16`}
              onChange={(e) => setYears(e.target.value.replace(",", ".").replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 4))} />
            <span aria-hidden className="absolute right-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">years</span>
          </div>
        </div>
      )}
      <Rupees id="income-repay" label="Monthly loan repayments" value={repay} onChange={setRepay}
        hint={saved.listed > 0 ? `${formatMUR(Math.round(saved.listed))} is from the loans in your profile. Add anything else you repay.` : "All your loans and cards together. Enter 0 if you have none."} />
      {tooLow && <p role="alert" className="text-[13px] text-danger-strong">The loans in your profile already add up to {formatMUR(Math.round(saved.listed))}. To lower this, change them in your profile.</p>}
      <Share ask={ask} income={Number(income)} repayments={Number(repay)} ratePct={ratePct} />
      {save.isError && <p role="alert" className="text-[14px] text-danger-strong">{save.error.message}</p>}
      <Button type="submit" className="w-full" disabled={!ready || save.isPending}>{save.isPending ? "Saving…" : "Continue"}</Button>
    </form>
  );
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="py-3 border-b border-line last:border-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="text-[16px] font-semibold text-ink">{value}{note && <span className="block text-[13px] font-normal text-muted">{note}</span>}</dd>
    </div>
  );
}

/** `editing`: straight to the form, for a client who wants to change something. */
export function IncomeStep({ saved, ask, ratePct, editing = false, onDone }: { saved: Income; ask: Ask; ratePct: number; editing?: boolean; onDone: () => void }) {
  const save = useSaveIncome();
  const known = !!saved.work && !!saved.income && (saved.work === "retired" || saved.years != null);
  const [form, setForm] = useState(editing || !known);
  if (form) return <Form saved={saved} ask={ask} ratePct={ratePct} onDone={onDone} />;
  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink leading-tight">Is this still right?</h2>
        {saved.confirmed_at && <p className="text-[14px] text-muted mt-1.5">You told us on {new Date(saved.confirmed_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.</p>}
      </div>
      <dl className="rounded-2xl bg-white border border-line px-4">
        <Row label="How you earn" value={WORK[saved.work!] ?? saved.work!} />
        <Row label={saved.work === "retired" ? "Pension before deductions" : "Pay before deductions"} value={`${formatMUR(Math.round(saved.income!))} a month`} />
        {saved.work !== "retired" && <Row label="Time in this job" value={`${saved.years} ${saved.years === 1 ? "year" : "years"}`} />}
        <Row label="You repay now" value={saved.repayments > 0 ? `${formatMUR(Math.round(saved.repayments))} a month` : "Nothing"} />
      </dl>
      {save.isError && <p role="alert" className="text-[14px] text-danger-strong">{save.error.message}</p>}
      <div className="flex flex-col gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate({ work: saved.work!, income: saved.income!, years: saved.years, repayments: saved.repayments }, { onSuccess: onDone })}>
          {save.isPending ? "One moment…" : "Yes, still right"}
        </Button>
        <Button variant="secondary" disabled={save.isPending} onClick={() => setForm(true)}>Something changed</Button>
      </div>
    </div>
  );
}
