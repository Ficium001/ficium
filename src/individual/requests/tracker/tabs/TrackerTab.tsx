import { Building2, CheckCircle2 } from "lucide-react";
import { TrackerTimeline }         from "../components/TrackerTimeline";
import { useDocumentsOwed, useLoanTracker } from "../hooks/useTracker";
import { StepsBar }                from "@/shared/ui/StepsBar";
import { LoadError }               from "@/shared/ui/LoadError";
import { cantLoad }                from "@/shared/lib/loadState";
import { locale } from "@/shared/settings/home";

const money = (v: number, currency: string) =>
  `${currency} ${Number(v).toLocaleString(locale(), { maximumFractionDigits: 0 })}`;

const fmtDate = (s: string | null) =>
  s
    ? new Date(s).toLocaleDateString(locale(), {
        day: "numeric", month: "short", year: "numeric",
      })
    : null;

interface TrackerTabProps {
  requestId: string;
  /** The request's: the deal is in it. */
  currency: string;
}

export function TrackerTab({ requestId, currency }: TrackerTabProps) {
  const query = useLoanTracker(requestId);
  const tracker = query.data;
  const owed = useDocumentsOwed(requestId);

  if (cantLoad(query)) return <LoadError what="The bank's progress" of={[query]} />;

  /* ── Loading ── */
  if (tracker === undefined) {
    return (
      <div className="space-y-3 py-2">
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex gap-3 animate-pulse">
            <div className="w-8 h-8 rounded-full bg-ink/[0.07] shrink-0" />
            <div className="flex-1 pt-1 space-y-1.5">
              <div className="h-3.5 bg-ink/[0.07] rounded-sm w-2/3" />
              <div className="h-3 bg-ink/4 rounded-sm w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  /* ── No pipeline yet ── */
  if (!tracker || tracker.status === "pending") {
    return (
      <div className="py-8 text-center space-y-1">
        <div className="font-semibold text-ink text-[15px]">No steps to show</div>
        <div className="text-[13px] text-muted max-w-xs mx-auto leading-relaxed">
          If the bank whose offer you accept shares its steps, you follow them here. Its answer is in the Bids tab.
        </div>
      </div>
    );
  }

  const isComplete = tracker.status === "completed";

  return (
    <div className="space-y-5">

      {/* Institution + deal header */}
      <div className="bg-paper rounded-2xl px-4 py-4 space-y-2">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <Building2 size={13} className="shrink-0" />
          <span className="font-semibold text-ink">{tracker.institution_name}</span>
        </div>
        <div className="flex gap-4 text-[12px]">
          <div>
            <div className="text-[9px] text-muted uppercase tracking-widest font-bold">Amount</div>
            <div className="font-bold text-ink">{money(tracker.deal_amount, currency)}</div>
          </div>
          <div>
            <div className="text-[9px] text-muted uppercase tracking-widest font-bold">Rate</div>
            <div className="font-bold text-ink">{(tracker.deal_rate * 100).toFixed(2)}%</div>
          </div>
          <div>
            <div className="text-[9px] text-muted uppercase tracking-widest font-bold">Term</div>
            <div className="font-bold text-ink">{tracker.deal_term_months}m</div>
          </div>
        </div>
        {tracker.started_at && (
          <div className="text-[11px] text-muted">
            Started {fmtDate(tracker.started_at)}
            {tracker.completed_at && ` · Completed ${fmtDate(tracker.completed_at)}`}
          </div>
        )}
      </div>

      {/* Completion banner */}
      {isComplete && (
        <div className="flex items-center gap-3 bg-success-soft border border-success-line
                        rounded-2xl px-4 py-3">
          <CheckCircle2 size={20} className="text-success-strong shrink-0" />
          <div>
            <div className="text-[13px] font-semibold text-success-strong">All steps done</div>
            <div className="text-[12px] text-success-strong mt-0.5">
              {tracker.institution_name} has finished its steps for this deal.
            </div>
          </div>
        </div>
      )}

      <StepsBar steps={tracker.stages.map((s) => ({ label: s.label, status: s.status, dueAt: s.sla_due_at }))} over={tracker.status !== "active"} owed={owed} />

      {/* Stage timeline */}
      <div>
        <div className="text-[10px] font-bold text-muted uppercase tracking-widest mb-4">
          {tracker.institution_name}’s steps
        </div>
        <TrackerTimeline stages={tracker.stages} />
      </div>

      {/* Help note */}
      {!isComplete && (
        <div className="bg-ink/3 rounded-2xl px-4 py-3 text-[12px] text-muted leading-relaxed">
          Your provider will contact you directly if it needs anything from you.
        </div>
      )}
    </div>
  );
}
