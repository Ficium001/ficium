/** An offer's video and photos. More than one: swiped sideways, one at a time, with where you are. */
import { useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { safeMedia } from "../api/offers";
import type { OfferPost } from "../types";
import { OfferVideo } from "./OfferVideo";

const arrow = "absolute z-20 top-1/2 -translate-y-1/2 hidden sm:grid w-11 h-11 place-items-center rounded-full bg-white/90 text-ink shadow-sm";

/** `to`: in the list, where a tap goes. */
export function OfferMedia({ post, to, state }: { post: OfferPost; to?: string; state?: unknown }) {
  const image = safeMedia(post.image), video = safeMedia(post.video);
  const rail = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const cut = `w-full object-cover bg-surface ${video ? "aspect-square" : "aspect-[4/3]"}`;
  const slides: ReactNode[] = [
    ...(video ? [<OfferVideo key="video" post={post.id} src={video} poster={image} about={post.alt ?? post.title} inList={to ? true : undefined} />]
      : image ? [<img key={image} src={image} alt={post.alt ?? ""} loading="lazy" decoding="async" className={cut} />] : []),
    ...(post.more ?? []).flatMap((p, i) => { const src = safeMedia(p.image); return src ? [<img key={`${i} ${src}`} src={src} alt={p.alt ?? `Photo ${i + 2}`} loading="lazy" decoding="async" className={cut} />] : []; }),
  ];
  if (slides.length < 2) return <>{slides}</>;
  const show = (n: number) => rail.current?.scrollTo({ left: n * rail.current.clientWidth, behavior: "smooth" });
  return (
    <div className="relative" role="group" aria-roledescription="carousel" aria-label={`Photos: ${post.title}`}>
      {/* Above the link that covers the card, or a finger would never reach it. Each slide then has that link itself. */}
      <div ref={rail} tabIndex={0} onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        className="relative z-10 flex overflow-x-auto overscroll-x-contain snap-x snap-mandatory scrollbar-hide">
        {slides.map((s, i) => (
          <div key={i} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${slides.length}`} className="relative isolate shrink-0 w-full snap-center snap-always">
            {s}{to && <Link to={to} state={state} tabIndex={-1} aria-hidden="true" className="absolute inset-0" />}
          </div>
        ))}
      </div>
      <span aria-hidden="true" className="absolute z-20 top-3 right-3 rounded-full bg-ink/70 text-white text-[13px] font-semibold tabular-nums px-2.5 py-1 pointer-events-none">{at + 1}/{slides.length}</span>
      {at > 0 && <button type="button" aria-label="Previous photo" onClick={() => show(at - 1)} className={`${arrow} left-3`}><ChevronLeft size={20} aria-hidden /></button>}
      {at < slides.length - 1 && <button type="button" aria-label="Next photo" onClick={() => show(at + 1)} className={`${arrow} right-3`}><ChevronRight size={20} aria-hidden /></button>}
    </div>
  );
}
