import type { Bid } from "@/individual/requests/api/requests";
import { formatDistanceToNow } from "@/shared/lib/format";

const TINTS = [
  { background: "var(--color-info-tint)",      color: "var(--color-info-strong)" },
  { background: "var(--color-primary-tint)",   color: "var(--color-brand-deep)" },
  { background: "var(--color-highlight-tint)", color: "var(--color-highlight-strong)" },
  { background: "var(--color-warning-tint)",   color: "var(--color-warning-strong)" },
];

/** A bank's initials. The tint only tells banks apart: green and red are left out so none looks good or bad. */
export function BidderAvatar({ name }: { name: string }) {
  const words = name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  const initials = words.slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  return (
    <span aria-hidden="true" style={TINTS[(name.charCodeAt(0) || 0) % TINTS.length]}
      className="w-9 h-9 rounded-xl grid place-items-center text-[13px] font-bold shrink-0">
      {initials}
    </span>
  );
}

/** Who made the offer and when, plus what each side knows about the other. */
export function Bidder({ bid }: { bid: Bid }) {
  return (
    <div className="min-w-0">
      <BidderAvatar name={bid.institutionName} />
      <div className="font-display text-[16px] font-bold text-ink leading-tight mt-2 break-words">{bid.institutionName}</div>
      <div className="text-[12px] font-normal text-muted mt-0.5">Received {formatDistanceToNow(bid.submittedAt)}</div>
      {bid.institutionDisclosure === "anonymous" && (
        <div className="text-[12px] font-normal text-muted mt-0.5">Shows its name once you accept</div>
      )}
      {bid.institutionDisclosure === "named" && bid.identityShared && (
        <div className="text-[12px] font-normal text-success-strong mt-0.5">Has your details, as you agreed</div>
      )}
    </div>
  );
}
