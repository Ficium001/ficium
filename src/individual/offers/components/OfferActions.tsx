/** Save and share, on the card and on the page of an offer. */
import { useEffect, useState } from "react";
import { Bookmark, Share2 } from "lucide-react";
import { share } from "../api/offers";
import { count } from "../lib/count";
import { useSaved } from "../hooks/useSaved";
import type { OfferPost } from "../types";

const button = "relative z-10 flex-1 min-h-12 inline-flex items-center justify-center gap-2 text-[14px] font-semibold transition-colors";

export function OfferActions({ post }: { post: OfferPost }) {
  const { ids, save, query } = useSaved(), saved = ids.includes(post.id);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  const send = async () => {
    const how = await share(post);
    if (how) count(post.id, "shared");
    setCopied(how === "copied");
  };
  return (
    <div className="flex divide-x divide-line border-t border-line">
      <button type="button" aria-pressed={saved} aria-label={`Save: ${post.title}`} disabled={!query.data} onClick={() => save(post.id, !saved)} className={`${button} ${saved ? "text-ficium" : "text-fg-2 hover:text-ink"}`}>
        <Bookmark size={18} aria-hidden fill={saved ? "currentColor" : "none"} /> {saved ? "Saved" : "Save"}
      </button>
      <button type="button" aria-label={`Share: ${post.title}`} onClick={send} className={`${button} text-fg-2 hover:text-ink`}><Share2 size={18} aria-hidden /> <span role="status">{copied ? "Link copied" : "Share"}</span></button>
    </div>
  );
}
