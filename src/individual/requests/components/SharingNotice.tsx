import { UserCheck } from "lucide-react";
import { itemWords, otherItems, type ClientItem } from "@/shared/lib/clientInfo";

/**
 * Shown before posting when Ficium lets providers see identifying items from posting. The client
 * must agree to exactly this list: without it the request can't be posted here, and the server
 * never sends an item that was not on the list.
 */
export default function SharingNotice({ items, early, agreed, onChange, className = "" }: {
  items: ClientItem[];
  /** Items the client may also choose to share early, below. */
  early: ClientItem[];
  agreed: boolean; onChange: (v: boolean) => void; className?: string;
}) {
  const hidden = otherItems(items);
  return (
    <label className={`flex items-start gap-3 rounded-xl border border-ficium/25 bg-ficium/4 px-4 py-3.5 cursor-pointer ${className}`}>
      <input type="checkbox" checked={agreed} onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-5 h-5 shrink-0 accent-ficium" />
      <span>
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <UserCheck size={14} className="text-ficium shrink-0" aria-hidden /> I agree that providers see my {itemWords(items)} on this request
        </span>
        <span className="block text-[12px] text-muted mt-1 leading-relaxed">
          Every provider sees this as soon as you post.
          {hidden.length > 0 && ` Your ${itemWords(hidden)} stay${hidden.length === 1 ? "s" : ""} hidden until you accept an offer${early.length ? ", unless you choose to share earlier" : ""}.`}
        </span>
      </span>
    </label>
  );
}
