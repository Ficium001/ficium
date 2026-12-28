/** My joint request: who it waits for and what I can do meanwhile, or who is on it. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { Button } from "@/shared/ui";
import { createInvitation, getJointState, goAheadAlone, type JointState } from "@/individual/couple/api/couple";

const day = (s: string) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** What happened to the last invitation, for a request that still waits. */
function standing(i: JointState["invitation"]): [title: string, text: string] {
  if (!i) return ["Invite your partner", "No invitation went out yet. Banks see this request once your partner agrees."];
  if (i.status === "pending" && Date.parse(i.expiresAt) > Date.now()) {
    return ["Waiting for your partner", `We emailed ${i.email}. They have until ${day(i.expiresAt)} to agree. No bank sees this request before they do.`];
  }
  if (i.status === "declined") return ["Your partner said no", `${i.email} declined. Invite someone else, or go ahead alone.`];
  return ["Your partner did not answer", `The invitation to ${i.email} has run out. Send a new one, or go ahead alone.`];
}

export function JointCard({ requestId, waiting }: { requestId: string; waiting: boolean }) {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["joint", requestId], queryFn: () => getJointState(requestId), staleTime: 30_000 });
  const [email, setEmail] = useState("");
  const [inviting, setInviting] = useState(false);
  const refresh = () => Promise.all([["joint"], ["requests"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
  const step = useMutation({
    mutationFn: async (to: "invite" | "alone") => {
      const r = to === "invite" ? await createInvitation({ requestId, invitedEmail: email.trim() }) : await goAheadAlone(requestId);
      if (!r.ok) throw new Error(r.error);
    },
    onSuccess: async () => { setInviting(false); setEmail(""); await refresh(); },
  });

  // Not known is not "nobody": a request that waits always says so.
  if (!state.data && !waiting) return null;
  const people = state.data?.people ?? [];
  if (!waiting) {
    if (!people.length) return null;
    return (
      <div className="mt-4 rounded-2xl border border-line bg-white p-4 flex items-start gap-3">
        <Users size={18} aria-hidden className="text-ficium shrink-0 mt-0.5" />
        <div>
          <p className="text-[14px] font-semibold text-ink">You and {people.map((p) => p.name).join(" and ")}</p>
          <p className="text-[13px] text-muted mt-0.5 leading-relaxed">Banks see both incomes and what you both repay. The bank you choose asks you both to sign.</p>
        </div>
      </div>
    );
  }
  const [title, text] = state.data ? standing(state.data.invitation)
    : ["Waiting for your partner", state.isError ? "We couldn't load the invitation." : "Banks see this request once your partner agrees."];
  return (
    <section aria-labelledby="joint-title" className="mb-4 rounded-2xl border border-warning-line bg-warning-soft p-4">
      <h2 id="joint-title" className="text-[15px] font-bold text-ink">{title}</h2>
      <p className="text-[14px] text-ink mt-1 leading-relaxed">{text}</p>
      {inviting ? (
        <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); step.mutate("invite"); }}>
          <label className="block text-[13px] font-semibold text-ink">Partner's email
            <input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full min-h-12 rounded-xl border border-ink/15 bg-white px-4 text-[16px] font-normal text-ink outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/15" />
          </label>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={step.isPending || !email.trim()}>{step.isPending ? "Sending…" : "Send invitation"}</Button>
            <Button type="button" variant="secondary" size="sm" disabled={step.isPending} onClick={() => setInviting(false)}>Back</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2 mt-3">
          <Button size="sm" disabled={step.isPending} onClick={() => { setEmail(state.data?.invitation?.email ?? ""); setInviting(true); }}>{state.data?.invitation ? "Send a new invitation" : "Invite"}</Button>
          <Button variant="secondary" size="sm" disabled={step.isPending} onClick={() => step.mutate("alone")}>{step.isPending ? "One moment…" : "Go ahead alone"}</Button>
        </div>
      )}
      {step.isError && <p role="alert" className="text-[14px] text-danger-strong mt-2">{step.error.message}</p>}
    </section>
  );
}
