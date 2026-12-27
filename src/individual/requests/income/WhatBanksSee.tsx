/** The figures banks get about the client with this request: every one of them, from the function that sends them. */
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { uploadVaultDocument } from "@/individual/vault/api/vault";
import { formatAmount, formatMUR } from "@/shared/lib/format";
import { LOANS, WORK, type Seen } from "./income";

const n = (v: unknown) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
const money = (v: unknown) => formatMUR(Math.round(Number(v)));
const BANDS: Record<string, string> = { negative: "Below zero", "< 500k": "Under Rs 500,000", "500k-1M": "Rs 500,000 to 1 million", "1M-5M": "Rs 1 to 5 million",
  "5M-10M": "Rs 5 to 10 million", "10M-25M": "Rs 10 to 25 million", "25M-50M": "Rs 25 to 50 million", "> 50M": "Over Rs 50 million" };

/** One line per fact. A figure with no line of its own still shows, under its plain name: nothing is sent unseen. */
function seenRows(s: Seen): [label: string, value: string][] {
  const rows: [string, string][] = [];
  const used = new Set<string>();
  const take = (k: string) => { used.add(k); return s[k]; };
  const add = (label: string, value: string | null) => { if (value) rows.push([label, value]); };

  const work = take("employment_status"), years = n(take("years_employed")), kind = take("employment_type");
  add("Your work", work ? [WORK[String(work)] ?? String(work), kind ? String(kind) : "", years != null ? `${years} ${years === 1 ? "year" : "years"}` : ""].filter(Boolean).join(", ") : null);
  const income = n(take("gross_monthly_income"));
  const paidIn = take("income_currency"), own = n(take("income_amount"));
  const basis = take("income_basis"); take("income_verified");
  add("Pay", income != null ? `${own != null ? `${formatAmount(Math.round(own), String(paidIn))} a month, about ${money(income)}` : `${money(income)} a month`}, ${basis === "payslip_provided" ? "with a payslip" : "as you told us"}` : null);
  const repay = n(take("existing_monthly_repayment")), today = n(take("dsr_current_pct"));
  add("You repay now", repay == null ? null : repay === 0 ? "Nothing" : `${money(repay)} a month${today != null ? `, ${Math.round(today)}% of your pay` : ""}`);
  const post = n(take("dsr_post_pct")), rate = n(take("dsr_example_rate"));
  add("With this loan", post != null ? `About ${Math.round(post)}% of your pay${rate != null ? `, at ${+(rate * 100).toFixed(2)}% as an example` : ""}` : null);
  const loans = take("loan_breakdown");
  if (Array.isArray(loans)) for (const l of loans as Record<string, unknown>[]) {
    add(LOANS[String(l.type)] ?? "Loan", [l.bank, l.outstanding != null && `${money(l.outstanding)} left`, l.monthly != null && `${money(l.monthly)} a month`].filter(Boolean).join(", ") || null);
  }
  const owed = n(take("existing_loan_balance"));
  add("You owe in total", owed ? money(owed) : null);
  take("has_existing_loans");
  const worth = take("net_worth_band");
  add("What you own, less what you owe", worth ? BANDS[String(worth)] ?? String(worth) : null);
  const age = n(take("age"));
  add("Your age", age != null ? String(age) : null);
  const scores = [["health", n(take("health_score"))], ["risk", n(take("risk_score"))], ["affordability", n(take("affordability_score"))]] as const;
  const tier = take("risk_tier");
  const known = scores.filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`);
  add("Ficium's scores, out of 100", known.length ? known.join(", ").replace(/^./, (c) => c.toUpperCase()) + (tier ? `, group ${tier}` : "") : null);
  add("ID", take("kyc_verified") ? "Checked by Ficium" : "Not checked yet");
  for (const [k, v] of Object.entries(s)) if (!used.has(k) && v != null && typeof v !== "object") add(k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), String(v));
  return rows;
}

function Payslip() {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "sending" | string>("idle");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setState("sending");
    const r = await uploadVaultDocument(f, "payslip");
    if (!r.ok) return setState(r.error);
    await qc.invalidateQueries({ queryKey: ["my-income", "seen"] });
    setState("idle");
  };
  return (
    <div className="mt-4 rounded-xl border border-line p-4">
      <p className="text-[14px] font-semibold text-ink">Add a payslip if you have one</p>
      <p className="text-[13px] text-muted mt-1 leading-relaxed">Banks see that you added it, not the payslip. It stays in your documents until you send it to the bank you choose.</p>
      {state !== "idle" && state !== "sending" && <p role="alert" className="text-[13px] text-danger-strong mt-2">{state}</p>}
      <input ref={file} type="file" accept="image/jpeg,image/png,application/pdf" className="sr-only" tabIndex={-1} aria-label="Your payslip"
        onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <button type="button" disabled={state === "sending"} onClick={() => file.current?.click()}
        className="mt-3 min-h-11 px-4 rounded-xl border border-ink/15 text-[14px] font-semibold text-ink disabled:opacity-50">
        {state === "sending" ? "Adding it…" : "Take a photo or choose a file"}
      </button>
    </div>
  );
}

/** `items`: what this client's banks are shown from the start (name, phone…), as the admin set it. */
export function WhatBanksSee({ seen, anonymous, onEdit }: { seen: Seen; anonymous: boolean; onEdit: () => void }) {
  return (
    <section aria-labelledby="seen-title">
      <div className="flex items-center justify-between gap-3">
        <h3 id="seen-title" className="font-display text-[17px] font-bold text-ink">What banks will see</h3>
        <button type="button" onClick={onEdit} className="min-h-11 px-2 -mr-2 text-[14px] font-semibold text-ficium">Change</button>
      </div>
      <dl>
        {seenRows(seen).map(([label, value], i) => (
          <div key={`${label}${i}`} className="flex items-start justify-between gap-4 py-2.5 border-b border-line">
            <dt className="text-[13px] text-muted w-32 shrink-0">{label}</dt>
            <dd className="text-[14px] font-semibold text-ink text-right">{value}</dd>
          </div>
        ))}
      </dl>
      {anonymous && <p className="text-[13px] text-muted mt-3 leading-relaxed">They don't see your name, phone, email, address or ID number until you accept an offer.</p>}
      {seen.income_basis !== "payslip_provided" && <Payslip />}
    </section>
  );
}
