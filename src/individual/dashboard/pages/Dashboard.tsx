import { useState }         from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Plus, HandCoins, CreditCard, PiggyBank,
  Calculator, Wallet, ShieldCheck, TrendingUp, LineChart,
  Bell, LogOut, Briefcase,
} from "lucide-react";
import { useAuth }           from "@/features/auth/context/AuthContext";
import { useProfile, useMyRequests, useNextActions } from "@/individual/dashboard/hooks/useDashboard";
import { useUnreadCount } from "@/shared/notifications/useUnreadCount";
import { useDashboardInsights }  from "@/individual/dashboard/hooks/useDashboardInsights";
import { useSnapshot }           from "@/individual/money/networth/hooks/useSnapshot";
import { getGreeting } from "@/individual/dashboard/config/dashboard";
import { useNetWorthHistory } from "@/individual/money/finance/hooks/useFinanceReporting";
import {
  OnboardingBanners,
  SmartInsightsFeed, MarketTile, NextActions,
  LiveOffersSection,
} from "@/individual/dashboard/components";
import { WhatAreYouPlanningSection } from "@/individual/dashboard/components/WhatAreYouPlanningSection";
import { ActiveRequestCard } from "@/individual/requests/components/ActiveRequestCard";
import { DraftBanner } from "@/individual/requests/components/DraftBanner";
import { statusFilterKey } from "@/individual/requests/api/requests";
import { BottomNav, LoadError } from "@/shared/ui";
import { cantLoad, type Loading } from "@/shared/lib/loadState";
import { Hero, HeroButton, GradText, type HeroStat } from "@/shared/ui/dashboard";
import { FiciumLogo } from "@/shared/ui/FiciumLogo";
import { ErrorBoundary } from "@/core/error-boundary";
import { homeSign, locale } from "@/shared/settings/home";

/** Compact formatter for tight spaces (hero tile breakdown on mobile) —
 *  e.g. "Rs 1.2M" instead of "Rs 12,00,000", which overflows a narrow
 *  half-width grid cell. The full Net Worth card below keeps full numbers. */
function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${homeSign()} ${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${homeSign()} ${(n / 1_000).toFixed(0)}k`;
  return `${homeSign()} ${n}`;
}

/** A figure that isn't known yet, or couldn't be loaded. Never a zero: that reads as a fact. */
const unknown = (label: string, q: Loading): HeroStat => ({ label, display: "—", hint: cantLoad(q) ? "Not loaded" : undefined });

export default function Dashboard() {
  const { signOut, user } = useAuth();
  const navigate     = useNavigate();
  const [requestFilter, setRequestFilter] = useState<"open" | "accepted" | "rejected" | "expired" | "closed">("open");

  const profileQ  = useProfile();
  const requestsQ = useMyRequests();
  const snapshotQ = useSnapshot();
  const profile   = profileQ.data;
  const requests  = requestsQ.data ?? [];
  const snapshot  = snapshotQ.data;
  const { data: history = [] } = useNetWorthHistory(90);
  const { actions }      = useNextActions();
  const { insights, activeIdx, next } = useDashboardInsights();

  const kycVerified    = profile?.kycStatus === "verified";
  const hasDossier     = !!profile?.hasDossier;
  const readyToRequest = kycVerified && hasDossier;
  const mustFinishProfile = profile !== undefined && !readyToRequest; // not said before it is known
  const activeRequests = requests.filter((r) => r.status === "open").length;
  const totalNewBids   = requests.reduce((s, r) => s + r.bidCount, 0);
  const { data: unreadCount = 0 } = useUnreadCount(user?.id ?? null);
  const name           = profile?.firstName ?? profile?.fullName ?? "";

  // Real financial numbers from snapshot — zero if not entered yet
  const netWorth       = snapshot?.netWorth      ?? profile?.totalNetWorth ?? null;
  const totalAssets    = snapshot?.totalAssets    ?? 0;
  const totalLiabs     = snapshot?.totalLiabilities ?? 0;
  // Sparkline only from the user's real net-worth history (finance.net_worth_history);
  // with fewer than two points there is no trend to show, so none is drawn.
  const netWorthTrend  = history.length >= 2 ? history.map((p) => p.netWorth) : undefined;

  const handleSignOut = async () => { await signOut(); navigate("/"); };

  // Net worth: show the figure only when the user has actually entered
  // financial data (a real snapshot row, or a profile net-worth value).
  // Otherwise show a prompt — never a misleading "Rs 0".
  const hasNetWorth = (snapshot?.exists ?? false) || profile?.totalNetWorth != null;
  // Health score is always shown as a ring tile — the ring's color-coding
  // (green ≥70, amber ≥50, red below) already softens a low score visually,
  // so there's no need to hide the tile entirely like a flat-text number would.
  const healthScore = profile?.healthScore ?? null;

  const heroStats: HeroStat[] = [
    !snapshot && !hasNetWorth ? unknown("Net worth", snapshotQ)
      : hasNetWorth ? {
          label: "Net worth", value: netWorth ?? 0, prefix: `${homeSign()} `, format: "comma", accounting: true,
          sparkline: netWorthTrend, sparklineColor: "var(--color-brand-violet)",
          link: { label: "View breakdown →", onClick: () => navigate("/money?tab=assets") },
          breakdown: [
            { label: "Assets",      value: totalAssets > 0 ? fmtCompact(totalAssets) : "—" },
            { label: "Liabilities", value: totalLiabs  > 0 ? fmtCompact(totalLiabs)  : "—" },
          ],
        }
      : { label: "Net worth", display: "—", hint: "Add finances" },
    ...(requestsQ.data
      ? [{ label: "Active requests", value: activeRequests },
         { label: "New bids", value: totalNewBids, badge: totalNewBids > 0 ? "Live" : undefined }]
      : [unknown("Active requests", requestsQ), unknown("New bids", requestsQ)]),
    profile === undefined ? unknown("Health score", profileQ)
      : healthScore != null
      ? { label: "Health score", value: healthScore, suffix: "/100", ring: healthScore, ringMax: 100, link: { label: "Full report →", onClick: () => navigate("/money?tab=health") } }
      : { label: "Health score", display: "—", hint: "Complete profile" },
  ];

  return (
    <div className="min-h-screen bg-paper pb-28">

      {/* Storytelling hero header */}
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-4">
        {/* top chrome row: logo + actions */}
        <div className="flex items-center justify-between mb-4">
          <FiciumLogo heightPx={24} withWordmark wordmarkClassName="text-[18px] text-ink" />
          <div className="flex items-center gap-2">
            <Link
              to="/alerts"
              className="relative w-10 h-10 rounded-full bg-white border border-line grid place-items-center text-ink/70 hover:bg-ink/3 transition-colors no-underline"
              aria-label="Alerts"
            >
              <Bell size={16} />
              {unreadCount > 0 && (
                <span
                  className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[9px] font-bold grid place-items-center"
                  style={{ background: "linear-gradient(135deg,var(--color-brand-cta-2),var(--color-brand-magenta))" }}
                >
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Link>
            <button
              onClick={handleSignOut}
              aria-label="Sign out"
              className="w-10 h-10 rounded-full bg-white border border-line grid place-items-center text-ink/70 hover:text-bad hover:bg-ink/3 transition-colors"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>

        <Hero
          eyebrow={`${getGreeting().toUpperCase()} · ${new Date().toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" }).toUpperCase()}`}
          live={totalNewBids > 0}
          headline={
            name ? (
              totalNewBids > 0 ? (
                <>Hi {name}.<br /><GradText>{totalNewBids} new bid{totalNewBids > 1 ? "s" : ""}</GradText> {totalNewBids > 1 ? "are" : "is"} in.</>
              ) : (
                <>Hi {name}.<br />Let's get providers <GradText>competing for you.</GradText></>
              )
            ) : (
              <>Welcome back.<br />Let's get providers <GradText>competing for you.</GradText></>
            )
          }
          subline={
            mustFinishProfile
              ? "Finish your profile so providers can price an offer for you."
              : activeRequests > 0
              ? "Your requests are open to providers. Track them below."
              : "Post what you need and let providers come to you with their offers."
          }
          actions={
            <>
              <HeroButton onClick={() => navigate(mustFinishProfile ? "/onboarding/kyc" : "/requests/new")}>
                {mustFinishProfile ? "Complete profile" : "New request"}
              </HeroButton>
              <HeroButton variant="ghost" onClick={() => navigate("/markets")}>View markets</HeroButton>
            </>
          }
          stats={heroStats}
        />
      </div>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 py-6 space-y-6">

        <LoadError what="Some of your details" of={[profileQ, requestsQ, snapshotQ]} />

        {profile && (
          <OnboardingBanners kycVerified={kycVerified}
            kycInReview={profile?.kycStatus === "pending_review" || profile?.kycStatus === "under_review"} hasDossier={hasDossier} />
        )}

        <DraftBanner />

        {/* 1 — Live offers */}
        {requests.some(r => r.status === "open") && (
          <ErrorBoundary name="Live Offers">
            <LiveOffersSection />
          </ErrorBoundary>
        )}

        {/* 2 — Post a need */}
        <ErrorBoundary name="Planning">
          <WhatAreYouPlanningSection />
        </ErrorBoundary>

        {/* 2 — Active requests */}
        {requests.length > 0 && (() => {
          const FILTERS = [
            { key: "open",     label: "Open"     },
            { key: "accepted", label: "Accepted" },
            { key: "rejected", label: "Declined" },
            { key: "expired",  label: "Expired"  },
            { key: "closed",   label: "Closed"   },
          ] as const;
          const filtered = requests.filter(r => statusFilterKey(r.status) === requestFilter);
          return (
            <div>
              <div className="flex items-end justify-between mb-3">
                <div>
                  <h2 className="font-display text-[20px] sm:text-[24px] font-bold text-ink leading-tight">
                    Your Active <span className="text-ficium">Requests</span>
                  </h2>
                </div>
                <Link to="/requests" className="text-[12px] sm:text-[13px] text-muted font-semibold no-underline hover:text-ink pb-1 shrink-0 ml-4">
                  View all →
                </Link>
              </div>
              {/* Filter pills — segmented control */}
              <div className="flex items-center gap-2 mb-4 p-1 bg-ink/4 rounded-[16px] w-fit max-w-full overflow-x-auto scrollbar-hide">
                {FILTERS.map(f => {
                  const count = requests.filter(r => statusFilterKey(r.status) === f.key).length;
                  const active = requestFilter === f.key;
                  const META = {
                    open:     { dot: "var(--color-brand-2)", activeBg: "linear-gradient(135deg,var(--color-brand-2),var(--color-brand-3))" },
                    accepted: { dot: "var(--color-success-bright)", activeBg: "linear-gradient(135deg,var(--color-success),var(--color-success-bright))" },
                    rejected: { dot: "var(--color-danger-bright)", activeBg: "linear-gradient(135deg,var(--color-danger),var(--color-danger-bright))" },
                    expired:  { dot: "var(--color-warning-bright)", activeBg: "linear-gradient(135deg,var(--color-warning),var(--color-warning-bright))" },
                    closed:   { dot: "var(--color-fg-subtle)", activeBg: "linear-gradient(135deg,var(--color-fg-muted),var(--color-fg-subtle))" },
                  } as const;
                  const m = META[f.key];
                  return (
                    <button
                      key={f.key}
                      onClick={() => setRequestFilter(f.key)}
                      className="flex items-center gap-2 px-4 py-2 rounded-[12px] transition-all duration-200 font-semibold text-[13px] shrink-0"
                      style={
                        active
                          ? { background: m.activeBg, color: "var(--color-white)", boxShadow: "0 2px 8px color-mix(in srgb, var(--color-brand-2) 25%, transparent)" }
                          : { background: "transparent", color: "var(--color-fg-muted)" }
                      }
                    >
                      {!active && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: m.dot, opacity: 0.5 }} />}
                      {f.label}
                      {count > 0 && (
                        <span
                          className="text-[11px] font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center"
                          style={active ? { background: "rgba(255,255,255,0.25)", color: "var(--color-white)" } : { background: "rgba(0,0,0,0.08)", color: "var(--color-fg-2)" }}
                        >
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {filtered.length > 0 ? (
                <div className="flex gap-4 overflow-x-auto pb-2 scrollbar-hide -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
                  {filtered.map(r => (
                    <div key={r.id} className="shrink-0 w-[260px]">
                      <ActiveRequestCard request={r} />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-muted py-3">No {requestFilter} requests.</p>
              )}
            </div>
          );
        })()}

        {/* 4 — Smart Insights */}
        <ErrorBoundary name="Smart Insights">
          <SmartInsightsFeed insights={insights} activeIdx={activeIdx} onNext={next} />
        </ErrorBoundary>

        {/* 5 — Banks Compete */}
        <div>
          <SectionHeader
            eyebrow="Marketplace"
            title="Providers compete"
            highlight="for you"
            action={{ label: "View all offers →", to: "/requests" }}
          />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <MarketTile icon={<HandCoins size={18} />} label="Personal Loan"  title="Loans that compete for you"   metric="How it works" metricValue="Banks bid for you"  bg="bg-ficium"      href="/products/personal_loan" />
            <MarketTile icon={<CreditCard size={18} />} label="Credit Card"   title="Card offers tailored to you"  metric="How it works" metricValue="Compare card offers" bg="bg-brand-cta-2"  href="/products/credit_card" />
            <MarketTile icon={<PiggyBank size={18} />}  label="Deposit"       title="Deposits banks compete for"   metric="How it works" metricValue="Banks bid for them" bg="bg-warning-bright"   dark href="/products/fixed_deposit" />
            <MarketTile icon={<LineChart size={18} />}  label="Wealth"        title="Investments that find you"    metric="Not sure?"    metricValue="Find your fit"     bg="bg-success-bright" dark href="/requests/new?quiz=1" />
          </div>
        </div>

        {/* 6 — Tools */}
        <div>
          <SectionHeader
            title="Tools &"
            highlight="Calculators"
            action={{ label: "View all tools →", to: "/money?tab=calculators" }}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            {TOOLS.map(({ icon, bg, title, desc, to }) => (
              <Link key={title} to={to} className="no-underline">
                <div className="bg-white rounded-2xl border border-ink/6 shadow-xs p-4 sm:p-5 flex items-start gap-4 hover:shadow-card transition-all hover:-translate-y-0.5">
                  <div className={["w-10 h-10 rounded-xl grid place-items-center shrink-0", bg].join(" ")}>{icon}</div>
                  <div>
                    <div className="text-[13px] font-bold text-ink">{title}</div>
                    <div className="text-[11px] text-muted mt-0.5 leading-snug">{desc}</div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* 8 — Next Actions */}
        {actions.length > 0 && (
          <ErrorBoundary name="Next Actions">
            <NextActions actions={actions} />
          </ErrorBoundary>
        )}

      </div>

      {readyToRequest && (
        <Link
          to="/requests/new"
          className="fixed bottom-20 right-4 sm:right-8 z-30 inline-flex items-center gap-2 bg-ficium text-white px-4 py-3 sm:px-5 sm:py-3.5 rounded-pill shadow-ficium font-semibold no-underline text-[13px]"
        >
          <Plus size={16} /> New Request
        </Link>
      )}

      <BottomNav />
    </div>
  );
}

function SectionHeader({
  eyebrow, title, highlight, action,
}: {
  eyebrow?:  string;
  title:     string;
  highlight: string;
  action?:   { label: string; to: string };
}) {
  return (
    <div className="flex items-end justify-between mb-4">
      <div>
        {eyebrow && (
          <div className="text-[11px] font-bold text-muted uppercase tracking-widest mb-1">{eyebrow}</div>
        )}
        <h2 className="font-display text-[20px] sm:text-[24px] font-bold text-ink leading-tight">
          {title} <span className="text-ficium">{highlight}</span>
        </h2>
      </div>
      {action && (
        <Link to={action.to} className="text-[12px] sm:text-[13px] text-muted font-semibold no-underline hover:text-ink pb-1 shrink-0 ml-4">
          {action.label}
        </Link>
      )}
    </div>
  );
}

const TOOLS = [
  { icon: <Briefcase   size={20} className="text-ficium"      />, bg: "bg-ficium/10",  title: "My money",             desc: "Accounts, net worth and health",   to: "/money"        },
  { icon: <Calculator  size={20} className="text-ficium"      />, bg: "bg-ficium/10",  title: "Loan Calculator",      desc: "Estimate your monthly repayments", to: "/money?tab=calculators&tool=loan"     },
  { icon: <LineChart   size={20} className="text-success-strong" />, bg: "bg-success-soft", title: "Investment Calculator", desc: "Project your future wealth",       to: "/money?tab=calculators&tool=savings" },
  { icon: <Wallet      size={20} className="text-warning-strong"   />, bg: "bg-warning-soft",   title: "Affordability Check",  desc: "Find what you can afford",         to: "/money?tab=assets"         },
  { icon: <ShieldCheck size={20} className="text-brand-cta-2"  />, bg: "bg-primary-soft",  title: "Debt Analyser",        desc: "Understand your debt better",      to: "/money?tab=health"           },
  { icon: <TrendingUp  size={20} className="text-good"        />, bg: "bg-good/10",    title: "ROI Calculator",       desc: "Calculate your return on any asset", to: "/money?tab=calculators&tool=roi"      },
];
