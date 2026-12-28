import { locale } from "@/shared/settings/home";
/** Where a deal is, in the bank's own words: a segment for each step, and a sentence about now. Loans, savings and investments alike. */

export interface BankStep {
  label: string;
  status: "pending" | "active" | "awaiting_approval" | "completed" | "skipped" | "blocked";
  dueAt: string | null;
}

const open = (s: BankStep) => s.status === "active" || s.status === "awaiting_approval";
const day = (s: string) => new Date(s).toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" });

/** "Step 2 of 5" and what to expect. `over`: the deal is finished or closed. `owed`: documents the client still has to send. */
export function whereItIs(steps: BankStep[], over: boolean, owed = 0, now = Date.now()): { at: string; now: string } {
  const done = steps.filter((s) => s.status === "completed").length;
  if (over) return { at: done === steps.length ? "All steps done" : `${done} of ${steps.length} steps done`, now: "" };
  const at = steps.findIndex(open);
  // Never blame the bank's clock for papers the client still has.
  if (owed > 0) return { at: at < 0 ? `${done} of ${steps.length} steps done` : `Step ${at + 1} of ${steps.length}`, now: `The bank is waiting for ${owed === 1 ? "a document" : `${owed} documents`} from you.` };
  // A step the bank keeps to itself is under way.
  if (at < 0) return { at: `${done} of ${steps.length} steps done`, now: "The bank is working on your request." };
  const s = steps[at]!, others = steps.filter(open).length - 1;
  const when = !s.dueAt ? "" : new Date(s.dueAt).getTime() > now ? `, expected by ${day(s.dueAt)}` : ". It is taking longer than planned";
  return { at: `Step ${at + 1} of ${steps.length}`, now: `${s.label}${others ? ` and ${others} more at the same time` : ""}${when}.` };
}

const COLOR = (s: BankStep) => (s.status === "completed" ? "bg-ficium" : open(s) ? "bg-ficium/45" : "bg-ink/10");

export function StepsBar({ steps, over, owed = 0 }: { steps: BankStep[]; over: boolean; owed?: number }) {
  if (steps.length === 0) return null;
  const said = whereItIs(steps, over, owed);
  return (
    <div role="group" aria-label="Progress">
      <div className="flex gap-1" aria-hidden>
        {steps.map((s, i) => <span key={i} className={`h-2 flex-1 rounded-full ${COLOR(s)}`} />)}
      </div>
      <p className="mt-2 text-[13px] text-ink"><span className="font-semibold">{said.at}</span>{said.now && <span className="text-muted">. {said.now}</span>}</p>
    </div>
  );
}
