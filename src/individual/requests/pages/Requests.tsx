// =============================================================
// Ficium — Requests page (/requests)
// 2026 revamp: storytelling Hero + shared dashboard kit.
// Activity feed wired to real notifications DB.
// =============================================================
import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  Plus, FileText, ArrowRight, ChevronRight, Zap, Bell,
} from "lucide-react";
import { useMyRequests, useBankReadiness } from "../../dashboard/hooks/useDashboard";
import { useNotifications } from "@/individual/alerts/hooks/useAlerts";
import { timeAgo } from "@/individual/alerts/api/notifications";
import type { NotificationKind } from "@/individual/alerts/api/notifications";
import { ActiveRequestCard } from "@/individual/requests/components/ActiveRequestCard";
import { statusFilterKey } from "@/individual/requests/api/requests";
import { BottomNav, CardScroller, LoadError } from "@/shared/ui";
import { LiveDot } from "@/shared/ui/base/LiveDot";
import { cantLoad } from "@/shared/lib/loadState";
import {
  Hero, HeroButton, GradText, type HeroStat,
  Reveal, SectionHead, Panel, PanelHead, Feed, FeedItem, DarkCallout,
} from "@/shared/ui/dashboard";
import { DraftBanner } from "../components/DraftBanner";

// Map notification kind → Feed tone
const KIND_TONE: Record<NotificationKind, "good" | "warn" | "bad" | "blue" | "violet"> = {
  kyc_verified:     "good",
  kyc_rejected:     "bad",
  request_created:  "blue",
  request_expiring: "warn",
  request_rejected: "bad",
  request_declined_by_provider: "warn",
  bid_received:     "violet",
  bid_accepted:     "good",
  bid_expired:      "warn",
  chat_message:     "violet",
  bank_answer:      "blue",
  bank_answer_late: "warn",
  money_question:   "blue",
  system:           "blue",
};

export default function Requests() {
  const navigate = useNavigate();
  const requestsQ = useMyRequests();
  const requests  = requestsQ.data ?? [];
  const { score: readiness } = useBankReadiness();
  const alertsQ   = useNotifications();
  const notifications = alertsQ.data ?? [];

  const [statusFilter, setStatusFilter] = useState<"open" | "accepted" | "rejected" | "expired" | "closed">("open");

  const openRequests  = requests.filter(r => r.status === "open");
  const filteredRequests = requests.filter(r => statusFilterKey(r.status) === statusFilter);
  const totalOffers   = requests.reduce((s, r) => s + r.bidCount, 0);

  const heroStats: HeroStat[] = [
    ...(requestsQ.data
      ? [{ label: "Active requests",    value: openRequests.length },
         { label: "Providers offering", value: totalOffers, trend: totalOffers > 0 ? "live" : undefined, trendTone: "good" as const },
         { label: "Requests with offers", value: requests.filter(r => r.status === "open" && r.bidCount > 0).length }]
      : ["Active requests", "Providers offering", "Requests with offers"].map((label) => ({ label, display: "—" }))),
    readiness === null ? { label: "Readiness", display: "—" } : { label: "Readiness", value: readiness, suffix: "%" },
  ];


  return (
    <div className="min-h-screen bg-paper pb-28 lg:pb-10">
      <div className="mx-auto w-full max-w-[1400px] px-4 sm:px-6 lg:px-10 pt-4">

        <Hero
          eyebrow="YOUR MARKETPLACE"
          live={totalOffers > 0}
          headline={
            totalOffers > 0
              ? <>Providers are <GradText>competing for you.</GradText></>
              : <>Post a need.<br /><GradText>Let providers compete.</GradText></>
          }
          subline="You post what you need, and providers come to you with their offers."
          actions={
            <>
              <HeroButton onClick={() => navigate("/requests/new")}>Post a need</HeroButton>
              <HeroButton variant="ghost" onClick={() => navigate("/markets")}>Market rates</HeroButton>
            </>
          }
          stats={heroStats}
        />

        {/* Main grid */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 mt-10">

          {/* Card scroller */}
          {/* min-w-0: without it, this grid item defaults to min-width:auto
              and expands to fit the request-cards row's full content width,
              blowing out the 1fr column (and the whole grid) instead of
              containing the row — which silently breaks both the bounded
              scroll container and the visible sidebar next to it. */}
          <Reveal className="min-w-0">
            <DraftBanner className="mb-4" />
            <SectionHead
              title="Your requests"
              subtitle="Live requests — providers bid on each"
              to="/requests/new"
              toLabel="Post a need"
            />

            {cantLoad(requestsQ) ? (
              <LoadError what="Your requests" of={[requestsQ]} />
            ) : !requestsQ.data ? (
              <div className="flex gap-4 overflow-x-auto pb-2 scrollbar-hide">
                {[1,2,3].map(i => <div key={i} className="shrink-0 w-[260px] bg-white rounded-card h-[440px] animate-pulse border border-line" />)}
              </div>
            ) : requests.length === 0 ? (
              <Panel className="text-center py-12">
                <div className="w-16 h-16 rounded-[22px] bg-ficium/10 text-ficium grid place-items-center mx-auto mb-4">
                  <FileText size={28} />
                </div>
                <div className="font-display text-[22px] font-bold mb-2 text-ink">No requests yet</div>
                <p className="text-[14px] text-muted mb-6 max-w-[300px] mx-auto leading-relaxed">
                  Post your financing need and let providers compete for you.
                </p>
                <HeroButton onClick={() => navigate("/requests/new")}>Post a need</HeroButton>
              </Panel>
            ) : (
              <>
                {/* Status filter — segmented pill strip */}
                {(() => {
                  const FILTERS = [
                    { key: "open"     as const, label: "Open",     dot: "var(--color-brand-2)", activeBg: "linear-gradient(135deg,var(--color-brand-2),var(--color-brand-3))", activeText: "var(--color-white)" },
                    { key: "accepted" as const, label: "Accepted", dot: "var(--color-success-bright)", activeBg: "linear-gradient(135deg,var(--color-success),var(--color-success-bright))",   activeText: "var(--color-white)" },
                    { key: "rejected" as const, label: "Declined", dot: "var(--color-danger-bright)", activeBg: "linear-gradient(135deg,var(--color-danger),var(--color-danger-bright))",   activeText: "var(--color-white)" },
                    { key: "expired"  as const, label: "Expired",  dot: "var(--color-warning-bright)", activeBg: "linear-gradient(135deg,var(--color-warning),var(--color-warning-bright))",   activeText: "var(--color-white)" },
                    { key: "closed"   as const, label: "Closed",   dot: "var(--color-fg-subtle)", activeBg: "linear-gradient(135deg,var(--color-fg-muted),var(--color-fg-subtle))",   activeText: "var(--color-white)" },
                  ];
                  return (
                    <div className="flex items-center gap-2 mb-5 p-1 bg-ink/4 rounded-[16px] w-fit max-w-full overflow-x-auto scrollbar-hide">
                      {FILTERS.map(f => {
                        const count = requests.filter(r => statusFilterKey(r.status) === f.key).length;
                        const active = statusFilter === f.key;
                        return (
                          <button
                            key={f.key}
                            onClick={() => setStatusFilter(f.key)}
                            className="relative flex items-center gap-2 px-4 py-2 rounded-[12px] transition-all duration-200 font-semibold text-[13px] shrink-0"
                            style={
                              active
                                ? { background: f.activeBg, color: f.activeText, boxShadow: "0 2px 8px color-mix(in srgb, var(--color-brand-2) 25%, transparent)" }
                                : { background: "transparent", color: "var(--color-fg-muted)" }
                            }
                          >
                            {!active && (
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: f.dot, opacity: 0.5 }} />
                            )}
                            {f.label}
                            {count > 0 && (
                              <span
                                className="text-[11px] font-bold px-1.5 py-0.5 rounded-full min-w-[20px] text-center"
                                style={
                                  active
                                    ? { background: "rgba(255,255,255,0.25)", color: "var(--color-white)" }
                                    : { background: "rgba(0,0,0,0.08)", color: "var(--color-fg-2)" }
                                }
                              >
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                <CardScroller className="gap-4 pb-4 -mx-4 px-4 sm:mx-0 sm:px-0">
                  {filteredRequests.length === 0 ? (
                    <div className="shrink-0 w-full py-10 text-center text-[14px] text-muted">
                      No {statusFilter} requests.
                    </div>
                  ) : (
                    filteredRequests.map(r => (
                      <div key={r.id} className="shrink-0 w-[260px]">
                        <ActiveRequestCard request={r} />
                      </div>
                    ))
                  )}

                  {/* Post new card — always visible */}
                  <div className="shrink-0 w-[200px]">
                    <button
                      onClick={() => navigate("/requests/new")}
                      className="bg-white rounded-card border-2 border-dashed border-line w-full h-full min-h-[400px] flex flex-col items-center justify-center gap-3 hover:border-ficium/40 hover:bg-ficium/2 transition-all group"
                    >
                      <div className="w-12 h-12 rounded-full grid place-items-center shadow-ficium group-hover:scale-110 transition-transform"
                           style={{ background: "linear-gradient(135deg,var(--color-brand-2),var(--color-brand-3))" }}>
                        <Plus size={22} className="text-white" />
                      </div>
                      <span className="text-[12px] font-bold text-ink text-center px-4">Post New Request</span>
                    </button>
                  </div>
                </CardScroller>
              </>
            )}
          </Reveal>

          {/* Sidebar */}
          <div className="flex flex-col gap-5">

            <Reveal delay={80}>
              <Panel className="p-6!">
                <PanelHead
                  title="Activity"
                  subtitle="Latest across your requests"
                  action={<LiveDot className="w-2 h-2 bg-good" />}
                />
                {cantLoad(alertsQ) ? (
                  <LoadError what="Your activity" of={[alertsQ]} className="border-0 p-0" />
                ) : notifications.length === 0 ? (
                  <p className="text-[13px] text-muted text-center py-6">{alertsQ.data ? "No activity yet." : "Loading…"}</p>
                ) : (
                  <Feed>
                    {notifications.slice(0, 6).map((n, i) => (
                      <FeedItem
                        key={n.id}
                        tone={KIND_TONE[n.kind] ?? "blue"}
                        title={n.title}
                        time={timeAgo(n.createdAt)}
                        last={i === Math.min(notifications.length, 6) - 1}
                      />
                    ))}
                  </Feed>
                )}
              </Panel>
            </Reveal>

            {readiness !== null && <Reveal delay={160}>
              <DarkCallout
                title="Profile readiness"
                body="How complete your profile is, together with your financial health score. A fuller profile gives providers more to price an offer on."
                action={
                  <div className="w-full">
                    <div className="flex items-center gap-3 mb-5">
                      <div className="flex-1 h-2 bg-white/10 rounded-pill overflow-hidden">
                        <div className="h-2 rounded-pill" style={{ width: `${readiness}%`, background: "linear-gradient(90deg,var(--color-brand-2),var(--color-brand-3))" }} />
                      </div>
                      <span className="text-[13px] font-bold text-white">{readiness}%</span>
                    </div>
                    <Link
                      to="/advisor"
                      className="inline-flex items-center gap-2 bg-white/15 hover:bg-white/25 transition-colors text-white text-[13px] font-bold px-4 py-3 rounded-xl no-underline"
                    >
                      Open AI analysis <ArrowRight size={13} />
                    </Link>
                  </div>
                }
              />
            </Reveal>}

            <Reveal delay={240}>
              <Panel className="p-5!">
                <div className="font-display text-[16px] font-bold mb-3 text-ink">Quick actions</div>
                <div className="flex flex-col gap-2">
                  {[
                    { label: "Update financial profile", to: "/onboarding/dossier", icon: FileText },
                    { label: "Check notifications",      to: "/alerts",             icon: Bell    },
                    { label: "View market rates",        to: "/markets",            icon: Zap     },
                  ].map(q => (
                    <Link key={q.label} to={q.to} className="no-underline flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-ink/4 transition-colors group">
                      <div className="w-8 h-8 rounded-lg bg-ficium/10 grid place-items-center shrink-0">
                        <q.icon size={14} className="text-ficium" />
                      </div>
                      <span className="text-[13px] font-semibold text-ink/80">{q.label}</span>
                      <ChevronRight size={13} className="text-muted ml-auto group-hover:text-ink transition-colors" />
                    </Link>
                  ))}
                </div>
              </Panel>
            </Reveal>

          </div>
        </div>
      </div>

      <BottomNav />
    </div>
  );
}
