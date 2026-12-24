import { UserCheck } from "lucide-react";
import { itemWords, type ClientItem } from "@/shared/lib/clientInfo";

/**
 * Contract 1.11.0. Some providers bid with their name, others anonymously (Ficium decides which).
 * With this on, a provider that bids with its name receives the items Ficium allows at that stage once it
 * has bid, so it can check your file (for example with MCIB) and firm up its offer. Providers that
 * bid anonymously never receive them before you accept. Off by default.
 */
export default function NamedBidderConsent({
  items, checked, onChange, disabled, className = "",
}: { items: ClientItem[]; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; className?: string }) {
  if (items.length === 0) return null;
  return (
    <div className={`rounded-xl border border-line overflow-hidden ${className}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="w-full flex items-center gap-3 px-4 py-3.5 bg-white hover:bg-line/20 transition-colors disabled:opacity-60"
      >
        <div className={["w-9 h-9 rounded-lg grid place-items-center shrink-0", checked ? "bg-ficium/10" : "bg-ink/4"].join(" ")}>
          <UserCheck size={16} className={checked ? "text-ficium" : "text-muted"} />
        </div>
        <div className="flex-1 text-left">
          <p className="text-[13px] font-semibold text-ink">Share my details with providers that show their name</p>
          <p className="text-[11px] text-muted mt-0.5 leading-relaxed">
            A provider that bids with its name gets your {itemWords(items)} once it has bid, so it can check your
            file and firm up its offer. Providers that bid anonymously never get {items.length === 1 ? "it" : "them"} before you accept.
          </p>
        </div>
        <div className={["w-10 h-6 rounded-pill flex items-center px-0.5 transition-colors shrink-0", checked ? "bg-ficium justify-end" : "bg-ink/15 justify-start"].join(" ")}>
          <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
        </div>
      </button>
    </div>
  );
}
