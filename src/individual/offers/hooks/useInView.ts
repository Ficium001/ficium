import { useEffect, useState, type RefObject } from "react";

/** At least half of it is on the screen, or it fills half the screen. */
export function useInView(ref: RefObject<Element | null>): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver(([e]) => e && setInView(e.intersectionRatio >= 0.5 || e.intersectionRect.height >= window.innerHeight / 2), { threshold: [0, 0.25, 0.5, 0.75] });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [ref]);
  return inView;
}
