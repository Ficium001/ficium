/** Before posting: every bank sees the request, except those left out here. Not shown while there is nothing to choose. */
import { useId, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { isTooFew, names, outOf, type BankChoices } from "./banks";

export default function WhoCanSee({ choices, leftOut, onChange, className = "" }: {
  choices: UseQueryResult<BankChoices>; leftOut: string[] | null; onChange: (ids: string[]) => void; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const list = useId();
  const c = choices.data;
  if (!c) {
    // Their list counts all the same: the server applies it. They only can't see or change it here.
    return choices.isError ? (
      <p role="alert" className={`text-[13px] text-ink ${className}`}>We couldn't load which banks see this. Banks on your own list still won't.{" "}
        <button type="button" onClick={() => void choices.refetch()} className="min-h-11 px-2 font-semibold text-ficium">Try again</button></p>
    ) : null;
  }
  const out = outOf(c, leftOut), few = isTooFew(c, leftOut);
  const most = c.banks.length - c.min_left;         // how many can be left out
  const least = c.min_left === 1 ? "one bank" : `${c.min_left} banks`;
  if (out.length === 0 && (!c.on || most < 1)) return null;
  const full = out.length >= most, expanded = open || few;
  const toggle = (id: string, see: boolean) => onChange(see ? out.filter((b) => b.id !== id).map((b) => b.id) : [...out.map((b) => b.id), id]);

  return (
    <section aria-label="Who can see this request" className={`rounded-xl border bg-white ${few ? "border-warning-line" : "border-line"} ${className}`}>
      <div className="flex items-center gap-3 pl-4 pr-2 py-2.5">
        <span aria-hidden className="w-9 h-9 rounded-lg grid place-items-center shrink-0 bg-ficium/10"><Building2 size={16} className="text-ficium" /></span>
        <div className="flex-1 min-w-0">
          <p className="text-[13px] font-semibold text-ink">Who can see this request</p>
          <p className="text-[12px] text-muted mt-0.5 leading-relaxed">
            {out.length === c.banks.length ? "No bank" : out.length === 0 ? `All ${c.banks.length} banks that offer this` : `${c.banks.length - out.length} of ${c.banks.length} banks. Not ${names(out)}.`}
          </p>
        </div>
        {!few && (
          <button type="button" aria-expanded={expanded} aria-controls={list} onClick={() => setOpen(!open)}
            className="min-h-11 px-3 text-[14px] font-semibold text-ficium shrink-0">{open ? "Done" : "Change"}</button>
        )}
      </div>
      {expanded && (
        <div id={list} className="border-t border-line px-4 pt-3 pb-4">
          {few && (
            <p role="alert" className="text-[14px] text-warning-strong mb-2 leading-relaxed">
              {most < 1 ? c.banks.length === 1 ? `Only ${c.banks[0]!.name} offers this, and it is left out. Let it see the request, or don't post it yet.`
                : `Only ${c.banks.length} banks offer this, too few to leave one out. Let them all see it, or don't post it yet.`
                : `At least ${least} must be able to see it. Let ${out.length - most === 1 ? "one" : out.length - most} back in.`}
            </p>
          )}
          <p className="text-[13px] text-muted leading-relaxed">Untick a bank to keep this request from it. Fewer banks means fewer offers. Ficium doesn't tell a bank it was left out.</p>
          <ul className="mt-2">
            {c.banks.map((b) => {
              const sees = !out.some((o) => o.id === b.id), stuck = sees && (full || !c.on) && !b.left_out;
              return (
                <li key={b.id}>
                  <label className={`flex items-center gap-3 min-h-11 text-[15px] ${stuck ? "text-muted" : "text-ink"}`}>
                    <input type="checkbox" checked={sees} disabled={stuck || (sees && full)} onChange={(e) => toggle(b.id, e.target.checked)} className="w-5 h-5 shrink-0 accent-ficium" />
                    {b.name}
                  </label>
                </li>
              );
            })}
          </ul>
          {!few && full && <p className="text-[13px] text-muted mt-1">At least {least} must be able to see it.</p>}
        </div>
      )}
    </section>
  );
}
