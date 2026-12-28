/**
 * What happened on the client's account, newest first. Nobody can change or delete an entry: the database refuses
 * it (audit_logs_append_only).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download } from "lucide-react";
import { api, need } from "@/shared/lib/api";
import { cantLoad } from "@/shared/lib/loadState";
import { isNativeApp } from "@/shared/platform";
import { LoadError, PageShell } from "@/shared/ui";
import { locale } from "@/shared/settings/home";

interface Entry {
  id: string;
  action_category: string;
  event_label: string;
  resource_type: string | null;
  outcome: string;
  outcome_note: string | null;
  created_at: string;
}

const PAGE = 50;
const MOST = 1000; // what our API gives at once

const SAID: Record<string, string> = {
  "login": "Signed in", "login failed": "Sign-in failed", "kyc submitted": "Identity documents sent",
  "bid accepted": "Offer accepted", "request created": "Request posted",
};
const said = (label: string) => {
  const words = label.replace(/_/g, " ");
  return SAID[words.toLowerCase()] ?? words.charAt(0).toUpperCase() + words.slice(1);
};
const when = (iso: string) =>
  new Date(iso).toLocaleString(locale(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** One cell. A leading =, +, - or @ would be run as a formula by a spreadsheet. */
const cell = (value: string) => `"${/^[=+\-@\t\r]/.test(value) ? "'" : ""}${value.replace(/"/g, '""')}"`;

function download(entries: Entry[]): void {
  const rows = entries.map((e) => [e.created_at, said(e.event_label), e.resource_type ?? "", e.outcome, e.outcome_note ?? ""]);
  const csv = [["When", "What", "About", "Outcome", "Note"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = `ficium-activity-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export default function ClientAudit() {
  const [limit, setLimit] = useState(PAGE);
  const query = useQuery({
    queryKey: ["client-audit", limit],
    queryFn: async () => need(await api.get<Entry[]>(`/activity?limit=${limit}`)),
    staleTime: 30_000,
    placeholderData: keepPreviousData, // the list stays while more is fetched
  });
  const entries = query.data;

  return (
    <PageShell>
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-8">
        <Link to="/security" className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink mb-3">
          <ArrowLeft size={16} aria-hidden /> Security & privacy
        </Link>
        <h1 className="font-display text-[28px] font-extrabold text-ink leading-tight">Your activity</h1>
        <p className="text-[14px] text-muted mt-2 mb-6">What happened on your account, newest first. Entries can't be changed or deleted.</p>

        <LoadError what="Your activity" of={[query]} />
        {!entries && !cantLoad(query) && (
          <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3].map((i) => <div key={i} className="h-15 bg-ink/5 rounded-2xl animate-pulse" />)}</div>
        )}
        {entries?.length === 0 && <p className="text-[14px] text-muted">Nothing yet.</p>}
        {entries && entries.length > 0 && (
          <ul className="rounded-2xl bg-white border border-line px-4">
            {entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-4 min-h-15 py-3 border-b border-line last:border-0">
                <span>
                  <span className="block text-[15px] font-semibold text-ink">{said(e.event_label)}</span>
                  <span className="block text-[13px] text-muted">{when(e.created_at)}</span>
                </span>
                {e.outcome !== "success" && (
                  <span className={`text-[12px] font-semibold capitalize ${e.outcome === "expired" ? "text-warning-strong" : "text-danger-strong"}`}>{e.outcome}</span>
                )}
              </li>
            ))}
          </ul>
        )}

        {entries && entries.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-4">
            {entries.length >= limit && limit < MOST && (
              <button type="button" disabled={query.isFetching} onClick={() => setLimit((n) => Math.min(n + PAGE, MOST))}
                className="min-h-11 px-4 rounded-xl border border-line bg-white text-[14px] font-semibold text-ink disabled:opacity-50">
                {query.isFetching ? "Loading…" : "Show more"}
              </button>
            )}
            {/* The phone app has no downloads. */}
            {!isNativeApp() && (
              <button type="button" onClick={() => download(entries)}
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-line bg-white text-[14px] font-semibold text-ink">
                <Download size={15} aria-hidden /> Download as CSV
              </button>
            )}
          </div>
        )}
      </div>
    </PageShell>
  );
}
