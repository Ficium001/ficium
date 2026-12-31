/** One of Ficium's offers in the list. The whole card opens it. */
import { Link, useLocation } from "react-router-dom";
import { Share2 } from "lucide-react";
import { formatHome, formatTerm } from "@/shared/lib/format";
import { pathOf, safeImage } from "../api/offers";
import type { Listed } from "../lib/sort";
import type { OfferPost } from "../types";

/** The example of a loan, and what part of the pay it takes when we know it. */
function Example({ post, pay }: Pick<Listed, "post" | "pay">) {
  if (!post.amount || !post.term) return null;
  const example = `Example: ${formatHome(post.amount)} over ${formatTerm(post.term)}`;
  if (!pay) return <p className="mt-3 text-[14px] text-muted">{example}</p>;
  return (
    <div className={`mt-3 rounded-xl px-3.5 py-2.5 text-[14px] leading-normal ${pay.fits ? "bg-success-soft text-success-strong" : "bg-surface text-fg-2"}`}>
      <p><strong className="font-semibold">{pay.percent}% of your pay</strong> with the loans you have.</p>
      {!pay.fits && <p>We count up to {pay.limit}% as fitting.</p>}
      <p>{example}</p>
      <p>About {formatHome(pay.monthly)} a month</p>
    </div>
  );
}

export function OfferCard({ offer: { post, product, pay }, category, onShare }: { offer: Listed; category?: string; onShare: (o: OfferPost) => void }) {
  const image = safeImage(post.image);
  const list = useLocation().search;   // to come back to the same tab and category
  return (
    <article className="relative bg-white border border-line rounded-2xl overflow-hidden hover:border-line-strong transition-colors">
      {image && <img src={image} alt={post.alt ?? ""} loading="lazy" decoding="async" className="w-full aspect-[4/3] object-cover bg-surface" />}
      <div className="p-4">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <p className="text-[13px] text-muted">{category && !product.label.includes(category) && `${category} · `}{product.label}</p>
            <h2 className="mt-0.5 font-display text-[20px] font-bold text-ink leading-tight">
              <Link to={pathOf(post)} state={{ list }} className="text-ink no-underline after:absolute after:inset-0 after:content-['']">{post.title}</Link>
            </h2>
          </div>
          <button type="button" onClick={() => onShare(post)} aria-label={`Share: ${post.title}`} className="relative z-10 -mt-1.5 -mr-1.5 w-11 h-11 grid place-items-center rounded-full text-muted hover:text-ink">
            <Share2 size={18} aria-hidden />
          </button>
        </div>
        <p className="mt-1.5 text-[15px] text-fg-2 leading-normal line-clamp-3">{post.text}</p>
        <Example post={post} pay={pay} />
      </div>
    </article>
  );
}
