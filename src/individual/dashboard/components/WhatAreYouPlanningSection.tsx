import { useNavigate, Link } from "react-router-dom";

type IC = { color: string };

/* ── Inline SVG icons ──────────────────────────────── */
const IconHouse       = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>);
const IconPerson      = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M12 12c2.7 0 4-1.8 4-4s-1.3-4-4-4-4 1.8-4 4 1.3 4 4 4zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg>);
const IconCar         = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M18.9 6C18.7 5.4 18.1 5 17.5 5h-11c-.7 0-1.2.4-1.4 1L3 12v8c0 .6.4 1 1 1h1c.6 0 1-.4 1-1v-1h12v1c0 .6.4 1 1 1h1c.6 0 1-.4 1-1v-8L18.9 6zM6.5 16c-.8 0-1.5-.7-1.5-1.5S5.7 13 6.5 13s1.5.7 1.5 1.5S7.3 16 6.5 16zm11 0c-.8 0-1.5-.7-1.5-1.5s.7-1.5 1.5-1.5 1.5.7 1.5 1.5-.7 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/></svg>);
const IconRenovation  = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M13.7 2.3a1 1 0 0 0-1.4 0L8 6.6 3.7 2.3A1 1 0 0 0 2.3 3.7L6.6 8l-4.3 4.3a1 1 0 0 0 1.4 1.4L8 9.4l4.3 4.3a1 1 0 0 0 1.4-1.4L9.4 8l4.3-4.3a1 1 0 0 0 0-1.4zM19 11h-1V3a1 1 0 0 0-2 0v8h-1a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1zm-1 8h-2v-6h2v6z"/></svg>);
const IconGradCap     = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M12 3 1 9l4 2.2V16l7 4 7-4v-4.8L23 9 12 3zm6.8 6L12 12.7 5.2 9 12 5.3 18.8 9zM17 14.4l-5 2.9-5-2.9v-2.7l5 2.8 5-2.8v2.7z"/></svg>);
const IconCreditCard  = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: color }}><rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20"/><path d="M6 15h4"/></svg>);
const IconBank        = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M4 10v7h3v-7H4zm6 0v7h3v-7h-3zm-5 9h14v2H5v-2zm11-9v7h3v-7h-3zM12 1L2 6v2h20V6L12 1z"/></svg>);
const IconSeedling    = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M12 22a1 1 0 0 1-1-1v-5.06C6.94 15.5 4 12.36 4 8.5V6a1 1 0 0 1 1-1h2.5C9.9 5 12 6.8 12 9.5V11c0-2.7 2.1-4.5 4.5-4.5H19a1 1 0 0 1 1 1v2.5c0 3.86-2.94 7-7 7.44V21a1 1 0 0 1-1 1z"/></svg>);
const IconShares      = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: color }}><path d="M3.5 18.5l4-4 4 4 6-8 3.5 4.5"/><circle cx="19" cy="5" r="2" stroke="none" style={{ fill: color }} /></svg>);
const IconFunds       = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z"/></svg>);
const IconBonds       = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" style={{ fill: color }}><path d="M6.5 10h-2v7h2v-7zm6 0h-2v7h2v-7zm8.5 9H2v2h19v-2zm-2.5-9h-2v7h2v-7zM11.5 1L2 6v2h19V6l-9.5-5z"/></svg>);
const IconStack       = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="30" height="30" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: color }}><path d="M12 2 2 7l10 5 10-5-10-5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>);
const IconCompass     = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="18" height="18" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: color }}><circle cx="12" cy="12" r="10"/><path d="M16.2 7.8l-2.1 6.3-6.3 2.1 2.1-6.3z" stroke="none" style={{ fill: color }} /></svg>);
const IconArrowRight  = ({ color }: IC) => (<svg viewBox="0 0 24 24" width="15" height="15" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" style={{ stroke: color }}><path d="M5 12h14M13 6l6 6-6 6"/></svg>);

/* ── Financing product definitions ─────────────────────────── */
const FINANCING = [
  { id: "mortgage",   Icon: IconHouse,      label: "Home Loan",       desc: "Compare lowest mortgage rates",  route: "/requests/new?type=mortgage",   bg: "var(--color-info-tint)", color: "var(--color-info-strong)" },
  { id: "personal",   Icon: IconPerson,     label: "Personal Loan",   desc: "Quick funds for your needs",     route: "/requests/new?type=personal",   bg: "var(--color-highlight-tint)", color: "var(--color-highlight-strong)" },
  { id: "vehicle",    Icon: IconCar,        label: "Vehicle Loan",    desc: "Best rates for your dream car",  route: "/requests/new?type=vehicle",    bg: "var(--color-warning-tint)", color: "var(--color-warning)" },
  { id: "renovation", Icon: IconRenovation, label: "Renovation Loan", desc: "Finance your home improvements", route: "/requests/new?type=renovation", bg: "var(--color-primary-tint)", color: "var(--color-brand-cta-2)" },
  { id: "education",  Icon: IconGradCap,    label: "Education Loan",  desc: "Invest in your future",          route: "/requests/new?type=education",  bg: "var(--color-success-tint)", color: "var(--color-success)" },
  { id: "creditcard", Icon: IconCreditCard, label: "Credit Card",     desc: "Compare cashback & rewards",     route: "/requests/new?type=credit",     bg: "var(--color-danger-tint)", color: "var(--color-danger)" },
] as const;

/* ── Save & Earn / Invest card definitions ─────────────────── */
const SAVE_AND_EARN = [
  { id: "deposit", Icon: IconBank,     label: "Fixed Deposit",   desc: "Earn guaranteed returns up to",         rate: "6.25%", rateSub: "p.a.", route: "/requests/new?type=deposit", bg: "var(--color-success-tint)", iconBg: "var(--color-success-line)", color: "var(--color-success-strong)" },
  { id: "savings", Icon: IconSeedling, label: "Savings Account", desc: "High interest savings account up to",   rate: "4.00%", rateSub: "p.a.", route: "/requests/new?type=savings", bg: "var(--color-success-tint)", iconBg: "var(--color-success-line)", color: "var(--color-success-strong)" },
] as const;

const INVEST = [
  { id: "equities", Icon: IconShares, label: "Stocks",              desc: "Invest in top companies",          route: "/requests/new?type=equities", bg: "var(--color-primary-tint)", iconBg: "var(--color-primary-line)", color: "var(--color-primary-strong)" },
  { id: "funds",    Icon: IconFunds,  label: "ETFs",                 desc: "Diversify with low-cost ETFs",     route: "/requests/new?type=funds",    bg: "var(--color-info-tint)", iconBg: "var(--color-info-line)", color: "var(--color-info-strong)" },
  { id: "bonds",    Icon: IconBonds,  label: "Bonds",                 desc: "Stable income with bonds",         route: "/requests/new?type=bonds",    bg: "var(--color-warning-tint)", iconBg: "var(--color-warning-line)", color: "var(--color-warning-strong)" },
  { id: "offshore", Icon: IconStack,  label: "Structured Products",   desc: "Enhanced returns with protection", route: "/requests/new?type=offshore", bg: "var(--color-highlight-tint)", iconBg: "var(--color-highlight-line)", color: "var(--color-highlight-strong)" },
] as const;

/* ── Financing tile: icon block + title + description + Compare → ── */
function FinancingTile({
  Icon, label, desc, route, bg, color, onClick,
}: {
  Icon: React.ComponentType<IC>;
  label: string;
  desc: string;
  route: string;
  bg: string;
  color: string;
  onClick: (route: string) => void;
}) {
  return (
    <button
      onClick={() => onClick(route)}
      className="rounded-[18px] p-[1.5px] bg-line hover:shadow-card hover:-translate-y-0.5 transition-all"
    >
      <div className="flex flex-col items-start text-left rounded-[16.5px] p-4 bg-white h-full">
        <div
          className="w-14 h-14 rounded-full flex items-center justify-center mb-3"
          style={{ background: bg }}
        >
          <Icon color={color} />
        </div>
        <div className="text-[13px] font-bold mb-1 bg-brand bg-clip-text text-transparent">
          {label}
        </div>
        <div className="text-[11px] text-muted leading-snug mb-2 min-h-[28px]">
          {desc}
        </div>
        <span className="text-[11px] font-bold bg-brand bg-clip-text text-transparent">
          Compare →
        </span>
      </div>
    </button>
  );
}

/* ── Colored product card: icon + title + desc + rate + Explore → ── */
function ProductCard({
  Icon, label, desc, rate, rateSub, route, bg, iconBg, color, onClick,
}: {
  Icon: React.ComponentType<IC>;
  label: string;
  desc: string;
  rate?: string;
  rateSub?: string;
  route: string;
  bg: string;
  iconBg?: string;
  color: string;
  onClick: (route: string) => void;
}) {
  return (
    <button
      onClick={() => onClick(route)}
      className="flex flex-col items-start text-left rounded-[18px] p-4 h-full min-h-[172px] hover:-translate-y-0.5 transition-transform"
      style={{ background: bg }}
    >
      {iconBg && (
        <div
          className="w-11 h-11 rounded-full flex items-center justify-center mb-3"
          style={{ background: iconBg }}
        >
          <Icon color={color} />
        </div>
      )}
      <div className="text-[13px] font-bold mb-1 leading-snug min-h-[32px]" style={{ color }}>
        {label}
      </div>
      <div className="text-[11px] leading-snug mb-2 flex-1" style={{ color, opacity: 0.75 }}>
        {desc}
        {rate && (
          <>
            {" "}
            <span className="text-[15px] font-extrabold font-display">{rate}</span>{" "}
            {rateSub && <span className="text-[10px] font-semibold">{rateSub}</span>}
          </>
        )}
      </div>
      <span className="text-[11px] font-bold" style={{ color }}>
        Explore →
      </span>
    </button>
  );
}

/* ── Main component ──────────────────────────────────────────── */
export function WhatAreYouPlanningSection() {
  const navigate = useNavigate();

  return (
    <div className="space-y-4">

      {/* ── Providers compete for you ── */}
      <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5">
        <div className="flex items-start justify-between mb-1">
          <h2 className="font-display text-[18px] sm:text-[20px] font-bold text-ink leading-tight">
            Providers compete <span className="text-ficium">for you</span>
          </h2>
          <Link to="/requests" className="text-[12px] sm:text-[13px] text-muted font-semibold no-underline hover:text-ink shrink-0 ml-4">
            View all →
          </Link>
        </div>
        <p className="text-[13px] text-muted mb-4">
          Providers review it and send you their best offer.
        </p>

        <p className="text-[11px] font-bold uppercase tracking-widest mb-3 bg-brand bg-clip-text text-transparent">
          Financing
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {FINANCING.map(({ id, Icon, label, desc, route, bg, color }) => (
            <FinancingTile key={id} Icon={Icon} label={label} desc={desc} route={route} bg={bg} color={color} onClick={navigate} />
          ))}
        </div>
      </div>

      {/* ── Save & Earn / Invest — same outlined card treatment as the
           "Providers compete for you" box above, for visual consistency.
           Rows still render as single grids so card heights line up;
           inner split just controls column width. ── */}
      <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4">

          <div>
            <p className="text-[11px] font-bold text-muted uppercase tracking-widest mb-3">
              Save &amp; Earn
            </p>
            <div className="grid grid-cols-2 gap-3">
              {SAVE_AND_EARN.map(({ id, Icon, label, desc, rate, rateSub, route, bg, iconBg, color }) => (
                <ProductCard key={id} Icon={Icon} label={label} desc={desc} rate={rate} rateSub={rateSub} route={route} bg={bg} iconBg={iconBg} color={color} onClick={navigate} />
              ))}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-bold text-muted uppercase tracking-widest mb-3">
              Invest
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {INVEST.map(({ id, Icon, label, desc, route, bg, iconBg, color }) => (
                <ProductCard key={id} Icon={Icon} label={label} desc={desc} route={route} bg={bg} iconBg={iconBg} color={color} onClick={navigate} />
              ))}
            </div>
          </div>

        </div>

        <button
          onClick={() => navigate("/requests/new?quiz=1")}
          className="w-full flex items-center gap-3 rounded-2xl px-4 py-3.5 mt-4 text-left border border-ficium/15 hover:border-ficium/30 transition-all"
          style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--color-brand-2) 6%, transparent), color-mix(in srgb, var(--color-brand-3) 6%, transparent))" }}
        >
          <div className="w-9 h-9 rounded-xl bg-white grid place-items-center shrink-0 shadow-sm">
            <IconCompass color="var(--color-primary)" />
          </div>
          <div className="flex-1">
            <div className="text-[13px] font-bold text-ink">Don't know where to invest or save, or what mix suits you?</div>
            <div className="text-[11px] text-muted">Click here — answer 3 quick questions and we'll point you to the right options</div>
          </div>
          <IconArrowRight color="var(--color-primary)" />
        </button>
      </div>
    </div>

  );
}
