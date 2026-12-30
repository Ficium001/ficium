/** Which alerts also come by email. Everything shows in the app whatever is chosen here. */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { api } from "@/shared/lib/api";
import { PageShell } from "@/shared/ui";

type Choices = Record<string, boolean>;
const KEY = ["alert-choices"];
const ALERTS: [key: string, label: string][] = [
  ["new_offer", "A new offer"],
  ["offer_ending", "Your offers are about to end"],
  ["bank_answer", "The bank's answer"],
  ["message", "A message about your request"],
  ["money", "Did your money arrive?"],
  ["no_offers", "Your request closed with no offers"],
  ["id_check", "Your ID check"],
];

function Switch({ label, on, busy, onChange }: { label: string; on: boolean; busy: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={() => onChange(!on)}
      className="w-14 h-11 grid place-items-center shrink-0 -mr-2 rounded-xl">
      <span aria-hidden className={["w-11 h-6.5 rounded-pill flex items-center px-0.5 transition-colors", on ? "bg-ficium justify-end" : "bg-ink/40 justify-start"].join(" ")}>
        <span className="w-5.5 h-5.5 rounded-full bg-white shadow-xs" />
      </span>
    </button>
  );
}

export default function YourAlerts() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const choices = useQuery({ queryKey: KEY, queryFn: async () => {
    const { data, error: e } = await api.get<Choices>("/alert-choices");
    if (e) throw new Error(e.message);
    return data;
  } });
  const change = useMutation({
    mutationFn: async (c: { alert: string; email: boolean }) => {
      const { data, error: e } = await api.patch<Choices>("/alert-choices", c);
      if (e) throw new Error(e.message);
      return data;
    },
    onSuccess: (saved) => { setError(""); qc.setQueryData(KEY, saved); },
    onError: (e) => setError(e.message),
  });

  return (
    <PageShell>
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-8">
        <Link to="/profile" className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink mb-3">
          <ArrowLeft size={16} aria-hidden /> Profile
        </Link>
        <h1 className="font-display text-[28px] font-extrabold text-ink leading-tight">Your alerts</h1>
        <p className="text-[14px] text-muted mt-2 mb-6">Everything shows in the app. Choose what we also email{user?.email ? <> to <span className="text-ink font-semibold break-all">{user.email}</span></> : " you"}.</p>
        {choices.isError && (
          <p role="alert" className="text-[14px] text-ink">{choices.error.message}{" "}
            <button type="button" onClick={() => void choices.refetch()} className="min-h-11 px-2 font-semibold text-ficium">Try again</button></p>
        )}
        {error && <p role="alert" className="text-[14px] text-danger-strong mb-3">{error}</p>}
        {choices.data && (
          <ul className="rounded-2xl bg-white border border-line px-4">
            {ALERTS.filter(([k]) => k === "bank_answer" || k in choices.data).map(([k, label]) => (
              <li key={k} className="flex items-center justify-between gap-4 min-h-15 border-b border-line last:border-0">
                <span className="text-[15px] font-semibold text-ink">{label}</span>
                {k === "bank_answer" ? <span className="text-[13px] text-muted">Always on</span>
                  : <Switch label={label} on={choices.data[k]} busy={change.isPending} onChange={(email) => change.mutate({ alert: k, email })} />}
              </li>
            ))}
          </ul>
        )}
        <p className="text-[13px] text-muted mt-4 leading-relaxed">Emails about your password and your account's security can't be turned off.</p>
      </div>
    </PageShell>
  );
}
