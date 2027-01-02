import { useEffect, useState } from "react";
import { RefreshCw }          from "lucide-react";
import { BottomNav, LoadError } from "@/shared/ui";
import { cantLoad }           from "@/shared/lib/loadState";
import {
  Hero, HeroButton, GradText, Reveal, SectionHead, type HeroStat,
}                             from "@/shared/ui/dashboard";
import { FiciumLogo }         from "@/shared/ui/FiciumLogo";
import { useNavigate }        from "react-router-dom";
import {
  useMarketData,
  useMarketNews,
  useMarketPreferences,
  useAiMarketSummary,
}                             from "@/individual/markets/hooks";
import {
  TickerStrip,
  StoryCallout,
  RatesSummaryBar,
  FxBestRates,
  MarketNewsFeed,
  PreferenceSheet,
  StoryModeToggle,
  StoriesGrid,
  AiMarketChat,
  FiciumCTA,
}                             from "@/individual/markets/components";
import type { TickerId, StoryMode } from "@/individual/markets/types";
import { locale } from "@/shared/settings/home";
import { RatesCredit } from "@/shared/components/RatesCredit";

// ─────────────────────────────────────────────────────────────────────────────
// Markets page — thin orchestrator. 2026 revamp: storytelling Hero header
// (replaces the bespoke gradient + MarketHeader), Reveal section entrances.
// All market components and data hooks preserved.
// ─────────────────────────────────────────────────────────────────────────────

export default function Markets() {
  const navigate = useNavigate();
  const { query: market, tickers } = useMarketData();
  const fxRates     = market.data?.fxRates ?? [];
  const lastUpdated = market.data?.fetchedAt;

  const {
    preferences, hasSaved, isSaving, save: savePreferences,
  } = useMarketPreferences();
  const { query: feed, news, forYouIds, stories } = useMarketNews(preferences);
  const { summary, isStreaming: aiStreaming }     = useAiMarketSummary(market.data);

  const [activeId,  setActiveId]  = useState<TickerId | null>(null);
  const [storyMode, setStoryMode] = useState<StoryMode>("everyday");
  const [prefsOpen, setPrefsOpen] = useState(false);

  // Saved default story mode wins once preferences settle.
  useEffect(() => {
    if (hasSaved) setStoryMode(preferences.defaultMode);
  }, [hasSaved, preferences.defaultMode]);

  const activeTicker = activeId
    ? tickers.find((t) => t.id === activeId) ?? null
    : null;

  // The data's own refresh time: today shows a time, older shows the date.
  const timeLabel = !lastUpdated || lastUpdated.getTime() === 0
    ? "—"
    : lastUpdated.toDateString() === new Date().toDateString()
      ? lastUpdated.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })
      : lastUpdated.toLocaleDateString(locale(), { day: "numeric", month: "short" });

  const heroStats: HeroStat[] = [
    { label: "Indicators tracked", value: tickers.length },
    ...(fxRates.length > 0 ? [{ label: "Banks compared", value: new Set(fxRates.flatMap((r) => r.banks.map((b) => b.bank))).size }] : []),
    feed.data ? { label: "Stories today", value: news.length } : { label: "Stories today", display: "—" },
  ];

  return (
    <div className="min-h-screen bg-paper pb-28 relative">
      <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-10 pt-4 space-y-5">

        {/* Chrome row: logo + live refresh control */}
        <div className="flex items-center justify-between">
          <FiciumLogo heightPx={24} withWordmark wordmarkClassName="text-[18px] text-ink" />
          <button
            onClick={() => { void market.refetch(); void feed.refetch(); }}
            disabled={market.isFetching}
            aria-label="Refresh market data"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-line text-ink/70 text-[12px] font-semibold hover:bg-ink/3 disabled:opacity-50 transition-colors"
          >
            <RefreshCw size={13} className={market.isFetching ? "animate-spin" : ""} />
            Updated {timeLabel}
          </button>
        </div>

        {/* Storytelling hero */}
        <Hero
          eyebrow="LIVE MARKET DATA"
          live
          headline={<>The market,<br /><GradText>in plain language.</GradText></>}
          subline="Live rates and news for Mauritius — explained by AI, grounded in real numbers, so you know exactly how it affects your money."
          actions={
            <>
              <HeroButton
                onClick={() => {
                  // Live per-bank FX rates when we have them; otherwise fall back to the request flow.
                  const el = document.getElementById("fx-rates");
                  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                  else navigate("/requests/new");
                }}
              >
                Compare provider rates
              </HeroButton>
              <HeroButton variant="ghost" onClick={() => navigate("/advisor")}>Ask the AI</HeroButton>
            </>
          }
          stats={heroStats}
        />

        <LoadError what="Market data" of={[market, feed]} />

        {/* Ticker strip */}
        {!cantLoad(market) && <Reveal>
          <TickerStrip tickers={tickers} activeId={activeId} onSelect={setActiveId} />
        </Reveal>}

        {/* Ticker story callout */}
        {activeTicker && <StoryCallout ticker={activeTicker} />}

        {/* AI streaming market summary */}
        {(summary || aiStreaming) && <Reveal>
          <RatesSummaryBar summary={summary} isStreaming={aiStreaming} />
        </Reveal>}

        {/* AI market Q&A — grounded in live data */}
        {market.data && <Reveal>
          <AiMarketChat marketData={market.data} />
        </Reveal>}

        {/* Best FX rates across all Mauritius banks */}
        {fxRates.length > 0 && (
          <div id="fx-rates" className="scroll-mt-20">
            <Reveal>
              <FxBestRates rates={fxRates} />
            </Reveal>
          </div>
        )}

        {/* Market news — personalised, scope-filterable */}
        {feed.data && <Reveal>
          <MarketNewsFeed
            news={news}
            forYouIds={forYouIds}
            personalised={hasSaved}
            onPersonalise={() => setPrefsOpen(true)}
          />
        </Reveal>}

        {/* Financial stories with mode toggle */}
        {feed.data && <Reveal>
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <SectionHead
                title="Financial stories"
                subtitle="Understand how the market affects your money"
              />
              <StoryModeToggle mode={storyMode} onChange={setStoryMode} />
            </div>
            <StoriesGrid stories={stories} mode={storyMode} />
          </div>
        </Reveal>}

        {/* CTA */}
        <FiciumCTA />

        <RatesCredit className="text-center" />

      </div>

      <PreferenceSheet
        open={prefsOpen}
        initial={preferences}
        isSaving={isSaving}
        onClose={() => setPrefsOpen(false)}
        onSave={async (next) => {
          const ok = await savePreferences({ ...next, defaultMode: storyMode });
          if (ok) setPrefsOpen(false);
        }}
      />

      <BottomNav />
    </div>
  );
}
