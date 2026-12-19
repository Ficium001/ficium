import { useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowRight, Check } from "lucide-react";
import { FiciumLogo } from "@/shared/ui/FiciumLogo";
import { Button } from "@/shared/ui";
import { usePrefersReducedMotion } from "@/shared/ui/motion/hooks";

// ─────────────────────────────────────────────────────────────────────────────
// AppWelcome — first launch in the iOS/Android app (the web keeps Splash).
// Three swipeable slides, then Create account / Sign in. Shown once: after
// that a signed-out launch goes straight to sign-in.
// ─────────────────────────────────────────────────────────────────────────────

const INTRO_SEEN_KEY = "ficium_app_intro_seen";
const GRADIENT = "linear-gradient(135deg, var(--color-brand-1) 0%, var(--color-brand-2) 50%, var(--color-brand-3) 100%)";

function introSeen(): boolean {
  try { return localStorage.getItem(INTRO_SEEN_KEY) === "1"; } catch { return false; }
}
function markIntroSeen(): void {
  try { localStorage.setItem(INTRO_SEEN_KEY, "1"); } catch { /* private mode: show it again, harmless */ }
}

type Slide = { title: string; accent: string; body: string; art: ReactNode };

const SLIDES: Slide[] = [
  {
    title: "Tell us what",
    accent: "you need.",
    body: "A loan, a savings plan or an investment. Post your request once, in a couple of minutes.",
    art: <RequestArt />,
  },
  {
    title: "Banks compete",
    accent: "for you.",
    body: "Banks and financial institutions answer your request with their best offers.",
    art: <OffersArt />,
  },
  {
    title: "Compare,",
    accent: "then choose.",
    body: "See the offers side by side and accept the one that suits you.",
    art: <ChooseArt />,
  },
];

export default function AppWelcome() {
  const navigate = useNavigate();
  const reducedMotion = usePrefersReducedMotion();
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const last = index === SLIDES.length - 1;

  if (introSeen()) return <Navigate to="/login" replace />;

  const goTo = (i: number) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: reducedMotion ? "auto" : "smooth" });
  };

  const leave = (to: string) => { markIntroSeen(); navigate(to); };

  return (
    <div className="min-h-dvh bg-paper text-ink flex flex-col"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>

      {/* Top bar: logo + Skip (Skip disappears on the last slide, where the choice is) */}
      <div className="flex items-center justify-between px-6 pt-5 h-16">
        <div className="flex items-center gap-2">
          <FiciumLogo heightPx={24} />
          <span className="font-display text-lg font-bold tracking-display">Ficium</span>
        </div>
        {!last && (
          <button type="button" onClick={() => goTo(SLIDES.length - 1)}
            className="text-sm font-semibold text-muted px-3 py-2 -mr-3">
            Skip
          </button>
        )}
      </div>

      {/* Slides — native horizontal swipe via scroll-snap */}
      <div ref={trackRef} role="region" aria-roledescription="carousel" aria-label="Introduction"
        onScroll={(e) => {
          const el = e.currentTarget;
          const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
          if (i !== index) setIndex(Math.min(SLIDES.length - 1, Math.max(0, i)));
        }}
        className="flex-1 flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SLIDES.map((s, i) => (
          <section key={s.accent} aria-roledescription="slide" aria-label={`${i + 1} of ${SLIDES.length}`}
            aria-hidden={i !== index}
            className="w-full shrink-0 snap-center flex flex-col px-6">
            <div className="flex-1 min-h-[240px] flex items-center justify-center py-6">{s.art}</div>
            {/* Fixed height so the text never jumps between slides */}
            <div className="h-[184px]">
              <h1 className="font-display font-bold text-[34px] leading-[1.05] tracking-display m-0">
                {s.title}<br />
                <span style={{ background: GRADIENT, WebkitBackgroundClip: "text", backgroundClip: "text", WebkitTextFillColor: "transparent" }}>
                  {s.accent}
                </span>
              </h1>
              <p className="text-[15px] leading-relaxed text-muted mt-3 m-0">{s.body}</p>
            </div>
          </section>
        ))}
      </div>

      {/* Bottom: dots + actions. Fixed height so the slides above never move. */}
      <div className="px-6 pb-6 pt-2 h-[196px] flex flex-col">
        <div className="flex items-center gap-2 mb-5" aria-hidden>
          {SLIDES.map((s, i) => (
            <span key={s.accent} className="h-2 rounded-pill transition-[width,background-color] duration-300"
              style={{ width: i === index ? 24 : 8, backgroundColor: i === index ? "var(--color-ficium)" : "color-mix(in srgb, var(--color-fg) 15%, transparent)" }} />
          ))}
        </div>

        {last ? (
          <div className="flex flex-col gap-3">
            <Button size="lg" fullWidth onClick={() => leave("/register/individual")}
              rightIcon={<ArrowRight size={18} />}>
              Create account
            </Button>
            <Button size="lg" variant="secondary" fullWidth onClick={() => leave("/login")}>
              I already have an account
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Button size="lg" fullWidth onClick={() => goTo(index + 1)} rightIcon={<ArrowRight size={18} />}>
              Next
            </Button>
            {/* Returning users can sign in from any slide */}
            <Link to="/login" onClick={markIntroSeen}
              className="text-center text-sm font-semibold text-ficium no-underline py-4">
              I already have an account
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Illustrations: the product's own UI, not stock photos ──────────────────────

function ArtFrame({ children }: { children: ReactNode }) {
  return (
    <div className="w-full max-w-[320px] rounded-[28px] p-5 shadow-ficium relative overflow-hidden" style={{ background: GRADIENT }}>
      <div className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-white/10" />
      <div className="relative flex flex-col gap-2.5">{children}</div>
    </div>
  );
}

function RequestArt() {
  return (
    <ArtFrame>
      <div className="flex gap-2 flex-wrap">
        {["Loan", "Savings", "Investment"].map((t, i) => (
          <span key={t} className={["px-3 py-1.5 rounded-pill text-xs font-semibold",
            i === 0 ? "bg-white text-ficium" : "bg-white/15 text-white"].join(" ")}>{t}</span>
        ))}
      </div>
      <div className="bg-white rounded-2xl p-4 mt-1">
        <div className="text-[11px] text-muted">Home loan</div>
        <div className="font-display text-[28px] font-bold tracking-display text-ink">Rs 2,500,000</div>
        <div className="text-[12px] text-muted">Over 20 years</div>
      </div>
      <div className="bg-white/15 text-white rounded-2xl py-3 text-center text-sm font-semibold">Post request</div>
    </ArtFrame>
  );
}

function OffersArt() {
  const rows = [
    { bank: "Bank A", rate: "4.10%" },
    { bank: "Bank B", rate: "4.25%" },
    { bank: "Bank C", rate: "4.40%" },
  ];
  return (
    <ArtFrame>
      <div className="text-white/80 text-xs font-semibold mb-0.5">3 offers received</div>
      {rows.map((r, i) => (
        <div key={r.bank} className={["rounded-2xl px-4 py-3 flex items-center justify-between",
          i === 0 ? "bg-white" : "bg-white/12 border border-white/15"].join(" ")}>
          <span className={["text-sm font-semibold", i === 0 ? "text-ink" : "text-white"].join(" ")}>{r.bank}</span>
          <span className={["font-display text-xl font-bold", i === 0 ? "text-ficium" : "text-white"].join(" ")}>{r.rate}</span>
        </div>
      ))}
    </ArtFrame>
  );
}

function ChooseArt() {
  return (
    <ArtFrame>
      <div className="bg-white rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-ink">Bank A</span>
          <span className="font-display text-xl font-bold text-ficium">4.10%</span>
        </div>
        <div className="grid grid-cols-2 gap-2 mt-3 text-[11px] text-muted">
          <div>Monthly<div className="text-ink font-semibold text-[13px]">Rs 15,280</div></div>
          <div>Fees<div className="text-ink font-semibold text-[13px]">Rs 5,000</div></div>
        </div>
      </div>
      <div className="bg-white text-ficium rounded-2xl py-3 flex items-center justify-center gap-1.5 text-sm font-bold">
        <Check size={16} /> Offer accepted
      </div>
    </ArtFrame>
  );
}
