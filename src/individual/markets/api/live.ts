import { api }        from "@/shared/lib/api";
import { TICKER_CONFIGS } from "../config/tickers";
import type {
  MarketDataResult, NewsResult,
  TickerId, TickerReading, FxRate,
  DepositRateRow, LendingRateRow,
  NewsItem, StoryItem, Direction, NewsCategory,
} from "../types";

/* What our API answers (api/_v1/everyone.ts). */
type TickerRow = {
  ticker_id: string; value: number; display_value: string | null; change_pct: number | null; direction: string | null;
  history: unknown; fetched_at: string;
};
type FxRow = { currency_code: string; bank_name: string; buy_rate: number; sell_rate: number; rate_basis: string | null };
type NewsRow = {
  id: string; headline: string; category: string; emoji: string; plain_english: string; body: string | null; scope: string | null;
  source_name: string | null; source_url: string | null; published_at: string; related_ticker_id: string | null;
};
type StoryRow = {
  id: string; emoji: string; category: string; related_cta: boolean | null; generated_at: string | null;
  headline_everyday: string; plain_everyday: string; detail_everyday: string | null;
  headline_finance: string; plain_finance: string; detail_finance: string | null;
};

// ─────────────────────────────────────────────────────────────────────────────
// Live market data, as the Edge Function cron last stored it. Shows "—" for
// what isn't there yet, so the page is never broken.
// ─────────────────────────────────────────────────────────────────────────────

// ── Helpers ────────────────────────────────────────────────────────────────

function toDirection(d: string | null): Direction {
  if (d === "up" || d === "down") return d;
  return "flat";
}

function formatDisplay(tickerId: TickerId, value: number): string {
  const pct = ["repo_rate", "avg_deposit_rate", "avg_lending_rate", "inflation_yoy"];
  if (pct.includes(tickerId))       return `${value.toFixed(2)}%`;
  if (tickerId === "semdex")        return new Intl.NumberFormat("en-MU").format(Math.round(value));
  return value.toFixed(2);
}

function calcSaving(currencyCode: string, best: number, worst: number): string {
  const diff = (best - worst) * 1000;
  const symbols: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", ZAR: "R" };
  const sym = symbols[currencyCode] ?? currencyCode;
  return `Rs ${Math.round(diff).toLocaleString("en-MU")} per ${sym}1,000`;
}

// ── fetchMarketData ────────────────────────────────────────────────────────

/** A reading older than this is shown with its date, never as current. */
export const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

export async function fetchMarketData(): Promise<MarketDataResult> {
  // Per-bank deposit and lending tables are NOT read: they held hand-entered
  // figures under real bank names, never a live feed. Per-bank FX rows are
  // shown only when they are real bank quotes (rate_basis = "live"); rows
  // computed from one mid-market rate plus assumed spreads must not name a
  // "best bank". Both return when real per-bank feeds exist.
  const { data, error } = await api.get<{ tickers: TickerRow[]; fx: FxRow[] }>("/markets");
  if (error) console.error("[markets] markets error:", error);

  // ── Ticker readings ──
  const readings = {} as MarketDataResult["readings"];

  // Pre-fill all tickers with nullish defaults so the page never breaks
  // on first deploy before the Edge Function has run.
  const ALL_TICKERS = Object.keys(TICKER_CONFIGS) as TickerId[];
  for (const id of ALL_TICKERS) {
    readings[id] = {
      value:        0,
      displayValue: "—",
      change:       0,
      direction:    "flat",
      history:      [],
      fetchedAt:    new Date(),
    };
  }

  let newest: Date | null = null;
  for (const row of data?.tickers ?? []) {
    const id = row.ticker_id as TickerId;
    if (!TICKER_CONFIGS[id]) continue;
    const r: TickerReading = {
      value:        Number(row.value),
      displayValue: row.display_value ?? formatDisplay(id, Number(row.value)),
      change:       Number(row.change_pct ?? 0),
      direction:    toDirection(row.direction),
      history:      Array.isArray(row.history)
        ? (row.history as number[]).map(Number)
        : [],
      fetchedAt: new Date(row.fetched_at),
    };
    readings[id] = r;
    if (!newest || r.fetchedAt > newest) newest = r.fetchedAt;
  }

  // ── FX rates — pivot to best/worst per currency ──
  const fxMap = new Map<string, { bank: string; rate: number; sellRate: number; basis: string }[]>();
  for (const row of data?.fx ?? []) {
    const code = row.currency_code;
    if (!fxMap.has(code)) fxMap.set(code, []);
    fxMap.get(code)!.push({
      bank:     row.bank_name,
      rate:     Number(row.buy_rate),
      sellRate: Number(row.sell_rate),
      basis:    row.rate_basis ?? "indicative",
    });
  }

  const CURRENCY_ORDER = ["USD", "EUR", "GBP", "ZAR"];
  const fxRates: FxRate[] = CURRENCY_ORDER
    .filter((c) => fxMap.has(c))
    .map((code) => {
      const rows = fxMap.get(code)!.sort((a, b) => b.rate - a.rate);
      const best  = rows[0];
      const worst = rows[rows.length - 1];
      return {
        currency:      `${code} / MUR`,
        currencyCode:  code,
        bestBank:      best.bank,
        bestRate:      best.rate,
        worstBank:     worst.bank,
        worstRate:     worst.rate,
        savingPer1000: calcSaving(code, best.rate, worst.rate),
        banks:         rows.map((r) => ({ bank: r.bank, buyRate: r.rate, sellRate: r.sellRate })),
        // Whole-currency badge: indicative unless every bank row is a real quote.
        isIndicative:  rows.some((r) => r.basis !== "live"),
        updatedAt:     new Date(),
      };
    });

  // Not shown until real per-bank feeds exist (see the note at the top).
  const depositRates: DepositRateRow[] = [];
  const lendingRates: LendingRateRow[] = [];

  return {
    readings,
    fxRates,
    depositRates,
    lendingRates,
    // When the data was last refreshed at source, not when this page loaded.
    fetchedAt: newest ?? new Date(0),
    source:    "live",
  };
}

// ── fetchMarketNews ─────────────────────────────────────────────────────────

export async function fetchMarketNews(): Promise<NewsResult> {
  const { data, error } = await api.get<{ news: NewsRow[]; stories: StoryRow[] }>("/markets/news");
  if (error) console.error("[markets] news error:", error);

  const items: NewsItem[] = (data?.news ?? []).map((row) => ({
    id:               row.id,
    headline:         row.headline,
    category:         row.category as NewsCategory,
    emoji:            row.emoji,
    plainEnglish:     row.plain_english,
    body:             row.body ?? undefined,
    scope:            row.scope === "global" ? "global" : "local",
    sourceName:       row.source_name ?? undefined,
    sourceUrl:        row.source_url ?? undefined,
    publishedAt:      new Date(row.published_at),
    relatedTickerId:  row.related_ticker_id as TickerId | undefined,
  }));

  const stories: StoryItem[] = (data?.stories ?? []).map((row) => ({
    id:          row.id,
    emoji:       row.emoji,
    category:    row.category as NewsCategory,
    relatedCTA:  row.related_cta ?? false,
    generatedAt: row.generated_at ? new Date(row.generated_at) : undefined,
    everyday: {
      headline: row.headline_everyday,
      plain:    row.plain_everyday,
      detail:   row.detail_everyday || undefined,
    },
    finance: {
      headline: row.headline_finance,
      plain:    row.plain_finance,
      detail:   row.detail_finance || undefined,
    },
  }));

  return {
    items,
    stories,
    fetchedAt: new Date(),
    source: "live",
  };
}
