/** On an open request: the banks it is kept from. One can be let in, which can't be taken back. */
import { useState } from "react";
import { EyeOff } from "lucide-react";
import { Button } from "@/shared/ui";
import { useLetIn, type RequestBanks } from "./banks";

export default function LeftOutBanks({ requestId, banks }: { requestId: string; banks: RequestBanks }) {
  const [asking, setAsking] = useState<string | null>(null);
  const letIn = useLetIn(requestId);
  if (banks.left_out.length === 0) return null;
  return (
    <section aria-labelledby="left-out" className="mt-4 rounded-2xl border border-line bg-white p-4">
      <h2 id="left-out" className="flex items-center gap-2 text-[14px] font-semibold text-ink"><EyeOff size={16} aria-hidden className="text-muted" /> Banks that can't see this request</h2>
      <ul className="mt-1">
        {banks.left_out.map((b) => (
          <li key={b.id} className="border-b border-line last:border-0 py-1">
            <div className="flex items-center justify-between gap-3 min-h-11">
              <span className="text-[15px] text-ink">{b.name}</span>
              {banks.can_let_in && asking !== b.id && (
                <button type="button" aria-label={`Let ${b.name} see it`} onClick={() => { letIn.reset(); setAsking(b.id); }} className="min-h-11 px-2 text-[14px] font-semibold text-ficium">Let it see</button>
              )}
            </div>
            {asking === b.id && (
              <div className="pb-3">
                <p className="text-[14px] text-ink leading-relaxed">{b.name} will see your request like any other bank. You can't take this back.</p>
                {letIn.isError && <p role="alert" className="text-[14px] text-danger-strong mt-2">{letIn.error.message}</p>}
                <div className="mt-3 flex gap-2">
                  <Button size="sm" disabled={letIn.isPending} onClick={() => letIn.mutate(b.id, { onSuccess: () => setAsking(null) })}>{letIn.isPending ? "Saving…" : "Let it see"}</Button>
                  <Button size="sm" variant="ghost" disabled={letIn.isPending} onClick={() => setAsking(null)}>Keep it out</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
