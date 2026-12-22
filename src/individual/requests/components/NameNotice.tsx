import { UserCheck } from "lucide-react";

/**
 * Shown before posting while Ficium has client anonymity switched off (app setting
 * privacy.client_anonymous). The client must agree: without it the request can't be posted here,
 * and the server never sends a name nobody agreed to share.
 */
export default function NameNotice({ agreed, onChange, className = "" }: {
  agreed: boolean; onChange: (v: boolean) => void; className?: string;
}) {
  return (
    <label className={`flex items-start gap-3 rounded-xl border border-ficium/25 bg-ficium/4 px-4 py-3.5 cursor-pointer ${className}`}>
      <input type="checkbox" checked={agreed} onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-5 h-5 shrink-0 accent-ficium" />
      <span>
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <UserCheck size={14} className="text-ficium" aria-hidden /> I agree that providers see my name on this request
        </span>
        <span className="block text-[12px] text-muted mt-1 leading-relaxed">
          They see it as soon as you post. Your phone, email, address and ID number stay hidden until you accept an
          offer, unless you choose to share them earlier.
        </span>
      </span>
    </label>
  );
}
