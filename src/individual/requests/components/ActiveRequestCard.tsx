// =============================================================
// Ficium — ActiveRequestCard v2
// Clean card: full gradient header, icon centered, bold body
// Matches the image reference aesthetic
// =============================================================
import { useNavigate } from "react-router-dom";
import {
  Home, Car, CreditCard, Briefcase, PiggyBank,
  TrendingUp, Banknote, Building2, Clock,
  CheckCircle2, ArrowRight, Users, XCircle,
} from "lucide-react";
import type { RequestSummary } from "@/individual/requests/api/requests";
import { statusLabel } from "@/individual/requests/api/requests";
import { locale } from "@/shared/settings/home";

const PRODUCT_CONFIG: Record<string, {
  icon:        React.ElementType;
  label:       string;
  from:        string;
  to:          string;
  accent:      string;
}> = {
  mortgage:           { icon: Home,       label: "Home Loan",     from: "var(--color-primary-strong)", to: "var(--color-night-3)", accent: "var(--color-primary)" },
  personal_loan:      { icon: Building2,  label: "Personal Loan", from: "var(--color-info)", to: "var(--color-info-deep)", accent: "var(--color-info-bright)" },
  credit_card:        { icon: CreditCard, label: "Credit Card",   from: "var(--color-primary)", to: "var(--color-night-3)", accent: "var(--color-primary)" },
  leasing:            { icon: Car,        label: "Vehicle Loan",  from: "var(--color-info-strong)", to: "var(--color-info-deep)", accent: "var(--color-info-bright)" },
  business_loan:      { icon: Briefcase,  label: "Business Loan", from: "var(--color-primary-strong)", to: "var(--color-night-3)", accent: "var(--color-primary)" },
  sme_loan:           { icon: Briefcase,  label: "SME Loan",      from: "var(--color-primary-strong)", to: "var(--color-night-3)", accent: "var(--color-primary)" },
  fixed_deposit:      { icon: PiggyBank,  label: "Fixed Deposit", from: "var(--color-chart-5)", to: "var(--color-info-deep)", accent: "var(--color-chart-9)" },
  investment_account: { icon: TrendingUp, label: "Investment",    from: "var(--color-info-strong)", to: "var(--color-night-3)", accent: "var(--color-info-bright)" },
  overdraft:          { icon: Banknote,   label: "Overdraft",     from: "var(--color-info-strong)", to: "var(--color-info-deep)", accent: "var(--color-brand-sky)" },
};

function getConfig(type: string) {
  return PRODUCT_CONFIG[type] ?? {
    icon: Building2, label: "Request",
    from: "var(--color-primary-strong)", to: "var(--color-night-3)", accent: "var(--color-primary)",
  };
}

const JOURNEY_STEPS = ["Submitted", "Under Review", "Bidding", "Offer Ready"];

function journeyProgress(r: RequestSummary) {
  if (r.status === "accepted") return 3;
  if (r.bidCount > 0)          return 2;
  if (r.status === "open")     return 1;
  return 0;
}

function fmtAmt(n: number, currency: string) {
  const c = currency === "MUR" ? "Rs" : currency;
  if (n >= 1_000_000) return `${c} ${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${c} ${(n / 1_000).toFixed(0)}k`;
  return `${c} ${n}`;
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(diff / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7)  return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString(locale(), { day: "numeric", month: "short" });
}

export function ActiveRequestCard({ request }: { request: RequestSummary }) {
  const navigate = useNavigate();
  const cfg      = getConfig(request.productType);
  const Icon     = cfg.icon;
  const progress = journeyProgress(request);
  const isClosed = request.status !== "open" && request.status !== "awaiting_consent";
  const pct      = Math.round((progress / (JOURNEY_STEPS.length - 1)) * 100);

  return (
    <div
      onClick={() => navigate(`/requests/${request.id}`)}
      className="bg-white rounded-[24px] border border-ink/6 shadow-md overflow-hidden cursor-pointer hover:shadow-xl hover:-translate-y-1 transition-all"
    >
      {/* Full-width gradient header */}
      <div
        className="relative flex flex-col items-center justify-center py-10 px-4"
        style={{ background: `linear-gradient(135deg, ${cfg.from}, ${cfg.to})` }}
      >
        {/* Status pill top-right */}
        <span
          className={[
            "absolute top-4 right-4 text-[10px] font-bold px-3 py-1.5 rounded-full uppercase tracking-wide text-white",
            request.status === "rejected" || request.status === "deal_declined" ? "bg-danger-bright/60" : "bg-white/25",
          ].join(" ")}
        >
          {statusLabel(request.status)}
        </span>

        {/* Centered icon */}
        <div className="w-16 h-16 rounded-2xl bg-white/20 grid place-items-center">
          <Icon size={32} className="text-white" />
        </div>

        {/* Rates offered so far */}
        {request.rateRange !== null && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-black/20 rounded-full px-3 py-1">
            <span className="text-[11px] font-bold text-white whitespace-nowrap">
              Offers {request.rateRange}
            </span>
          </div>
        )}
      </div>

      {/* Card body */}
      <div className="p-4 space-y-3">

        {/* Label + amount */}
        <div>
          <p className="text-[11px] text-muted font-medium mb-0.5">{cfg.label}</p>
          <p className="font-display text-[32px] font-extrabold text-ink leading-none tracking-tight">
            {fmtAmt(request.amount, request.currency)}
          </p>
          <p className="text-[11px] text-muted mt-1 flex items-center gap-1">
            <Clock size={10} /> {timeAgo(request.createdAt)}
          </p>
        </div>

        {/* Journey progress */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-bold text-muted uppercase tracking-wider">Journey</span>
            <span className="text-[10px] font-bold" style={{ color: cfg.accent }}>
              {JOURNEY_STEPS[progress]}
            </span>
          </div>

          {/* Bar */}
          <div className="relative mb-4">
            <div className="h-1.5 bg-ink/8 rounded-full">
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{ width: `${pct}%`, background: cfg.accent }}
              />
            </div>
            {/* Dots */}
            <div className="absolute top-[-3px] left-0 right-0 flex justify-between">
              {JOURNEY_STEPS.map((_, i) => (
                <div
                  key={i}
                  className="w-3 h-3 rounded-full border-2 border-white"
                  style={{ background: i <= progress ? cfg.accent : "var(--color-line)" }}
                />
              ))}
            </div>
            {/* Labels */}
            <div className="absolute -bottom-4 left-0 right-0 flex justify-between">
              {JOURNEY_STEPS.map((label, i) => (
                <span
                  key={label}
                  className={["text-[9px] font-semibold", i <= progress ? "text-ink/60" : "text-muted/40"].join(" ")}
                  style={{ width: "25%", textAlign: i === 0 ? "left" : i === JOURNEY_STEPS.length - 1 ? "right" : "center" }}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Status banner */}
        {request.status === "rejected" && (
          <div className="flex items-center gap-2 bg-danger-soft border border-danger-tint rounded-xl px-3 py-2.5">
            <XCircle size={13} className="text-danger-strong shrink-0" />
            <span className="text-[11px] text-danger-strong font-medium">Declined by the provider · post a new request to try again</span>
          </div>
        )}
        {request.status === "deal_declined" && (
          <div className="flex items-center gap-2 bg-danger-soft border border-danger-tint rounded-xl px-3 py-2.5">
            <XCircle size={13} className="text-danger-strong shrink-0" />
            <span className="text-[11px] text-danger-strong font-medium">The bank declined this deal · relist to get new offers</span>
          </div>
        )}
        {!isClosed && request.bidCount === 0 && (
          <div className="flex items-center gap-2 bg-warning-soft border border-warning-tint rounded-xl px-3 py-2.5">
            <Clock size={13} className="text-warning-strong shrink-0" />
            <span className="text-[11px] text-warning-strong font-medium">{request.status === "awaiting_consent" ? "Waiting for your partner to agree" : "Waiting for offers"}</span>
          </div>
        )}
        {request.bidCount > 0 && (
          <div className="flex items-center gap-2 bg-success-soft border border-success-tint rounded-xl px-3 py-2.5">
            <CheckCircle2 size={13} className="text-success-strong shrink-0" />
            <span className="text-[11px] text-success-strong font-medium">
              {request.bidCount} provider{request.bidCount !== 1 ? "s" : ""} competing for you
            </span>
          </div>
        )}

        {/* Provider count */}
        <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: cfg.accent }}>
          <Users size={12} />
          {request.bidCount > 0
            ? `${request.bidCount} providers offering`
            : "0 providers yet"}
        </div>

        {/* Dual CTAs */}
        <div className="flex gap-2 pt-1">
          <button
            onClick={e => { e.stopPropagation(); navigate(`/requests/new?type=${request.productType}`); }}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12px] font-bold border-2 transition-all hover:opacity-80"
            style={{ borderColor: cfg.accent, color: cfg.accent }}
          >
            New similar →
          </button>
          <button
            onClick={e => { e.stopPropagation(); navigate(`/requests/${request.id}`); }}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12px] font-bold text-white transition-all hover:opacity-90"
            style={{ background: cfg.accent }}
          >
            {request.bidCount > 0 ? "View offers" : "Track request"}
            <ArrowRight size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
