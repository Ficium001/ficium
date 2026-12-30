/** Banks the client never wants to see their requests. Counts for requests posted from now on. */
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useBankChoices, useSaveBankList } from "@/individual/requests/banks/banks";
import { PageShell } from "@/shared/ui";

export default function YourBanks() {
  const choices = useBankChoices();
  const save = useSaveBankList();
  const c = choices.data;
  const out = c?.banks.filter((b) => b.left_out).map((b) => b.id) ?? [];
  return (
    <PageShell>
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-8">
        <Link to="/profile" className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink mb-3">
          <ArrowLeft size={16} aria-hidden /> Profile
        </Link>
        <h1 className="font-display text-[28px] font-extrabold text-ink leading-tight">Who sees your requests</h1>
        <p className="text-[14px] text-muted mt-2 mb-6 leading-relaxed">Untick a bank you never want to ask, such as one you work for. Fewer banks means fewer offers.</p>
        {choices.isError && !c && (
          <p role="alert" className="text-[14px] text-ink">{choices.error.message}{" "}
            <button type="button" onClick={() => void choices.refetch()} className="min-h-11 px-2 font-semibold text-ficium">Try again</button></p>
        )}
        {save.isError && <p role="alert" className="text-[14px] text-danger-strong mb-3">{save.error.message}</p>}
        {c && c.banks.length === 0 && <p className="text-[14px] text-ink">There is nothing to choose yet.</p>}
        {!!c?.banks.length && (
          <ul className="rounded-2xl bg-white border border-line px-4">
            {c.banks.map((b) => (
              <li key={b.id} className="border-b border-line last:border-0">
                <label className="flex items-center gap-3 min-h-15 text-[15px] font-semibold text-ink">
                  <input type="checkbox" checked={!b.left_out} disabled={save.isPending || (!c.on && !b.left_out)} className="w-5 h-5 shrink-0 accent-ficium"
                    onChange={(e) => save.mutate(e.target.checked ? out.filter((id) => id !== b.id) : [...out, b.id])} />
                  {b.name}
                </label>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[13px] text-muted mt-4 leading-relaxed">
          This counts for requests you post from now on, joint ones included. You can change it for a single request before you post it. Ficium doesn't tell a bank it was left out.
        </p>
      </div>
    </PageShell>
  );
}
