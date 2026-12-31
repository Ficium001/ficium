/** One of Ficium's offers in the list. The whole card opens it. */
import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check } from "lucide-react";
import { formatHome, formatTerm } from "@/shared/lib/format";
import { pathOf, safeMedia } from "../api/offers";
import { useInView } from "../hooks/useInView";
import { count } from "../lib/count";
import type { Listed } from "../lib/listed";
import { OfferActions } from "./OfferActions";
import { OfferVideo } from "./OfferVideo";

export function OfferCard({ offer: { post, product, pay }, category }: { offer: Listed; category?: string }) {
  const image = safeMedia(post.image), video = safeMedia(post.video);
  const list = useLocation().search;   // to come back to the same category and filters
  const card = useRef<HTMLElement>(null), inView = useInView(card);
  useEffect(() => {
    if (!inView) return;
    const t = setTimeout(() => count(post.id, "viewed"), 1000);
    return () => clearTimeout(t);
  }, [inView, post.id]);
  return (
    <article ref={card} className="relative bg-white border border-line rounded-2xl overflow-hidden hover:border-line-strong transition-colors">
      {video ? <OfferVideo post={post.id} src={video} poster={image} about={post.alt ?? post.title} inList />
        : image && <img src={image} alt={post.alt ?? ""} loading="lazy" decoding="async" className="w-full aspect-[4/3] object-cover bg-surface" />}
      <div className="p-4">
        <p className="text-[13px] text-muted">{category && !product.label.includes(category) && `${category} · `}{product.label}</p>
        <h2 className="mt-0.5 font-display text-[20px] font-bold text-ink leading-tight">
          <Link to={pathOf(post)} state={{ list }} className="text-ink no-underline after:absolute after:inset-0 after:content-['']">{post.title}</Link>
        </h2>
        <p className="mt-1.5 text-[15px] text-fg-2 leading-normal line-clamp-3">{post.text}</p>
        {post.amount && post.term && <p className="mt-3 text-[14px] text-muted">Example: {formatHome(post.amount)} over {formatTerm(post.term)}</p>}
        {pay?.fits && <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-success-soft text-success-strong text-[13px] font-semibold pl-2 pr-3 py-1"><Check size={15} aria-hidden /> Fits your pay</p>}
      </div>
      <OfferActions post={post} />
    </article>
  );
}
