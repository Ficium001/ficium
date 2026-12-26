import { useState, useEffect } from "react";
import { streamAnswer }                from "@/shared/lib/streamAnswer";
import type { MarketDataResult }       from "../types";
import { aiValue } from "../lib/snapshot";

/**
 * One sentence on today's market, written by the AI from the figures on the page. Written again when the figures
 * change, but not within half an hour. Empty until it is there, and when it can't be written: the page then leaves
 * it out. Never a sentence of our own: it would read as today's news.
 */
const CACHE_TTL_MS = 30 * 60 * 1000;
let cachedSummary   = "";
let cacheTimestamp  = 0;

export function useAiMarketSummary(marketData: MarketDataResult | undefined): { summary: string; isStreaming: boolean } {
  const [summary,     setSummary]     = useState(cachedSummary);
  const [isStreaming, setIsStreaming] = useState(false);

  useEffect(() => {
    if (!marketData) return;

    // Use cache if fresh
    if (cachedSummary && Date.now() - cacheTimestamp < CACHE_TTL_MS) {
      setSummary(cachedSummary);
      return;
    }

    const { readings } = marketData;
    const snap = {
      repoRate:        aiValue(readings.repo_rate),
      usdMur:          aiValue(readings.usd_mur),
      eurMur:          aiValue(readings.eur_mur),
      gbpMur:          aiValue(readings.gbp_mur),
      semdex:          aiValue(readings.semdex),
      inflation:       aiValue(readings.inflation_yoy),
      usdChange:       readings.usd_mur?.change                ?? 0,
      semdexChange:    readings.semdex?.change                 ?? 0,
      inflationChange: readings.inflation_yoy?.change          ?? 0,
    };

    const leaving = new AbortController();
    let streamed = "";
    setIsStreaming(true);
    void streamAnswer("/api/market?action=summary", snap, {
      onToken: (t) => { streamed += t; setSummary(streamed); },
      onDone: (full) => {
        cachedSummary  = full;
        cacheTimestamp = Date.now();
        setSummary(full);
        setIsStreaming(false);
      },
      onError: () => { setSummary(cachedSummary); setIsStreaming(false); },
    }, leaving.signal);
    return () => leaving.abort();
  }, [marketData]);

  return { summary, isStreaming };
}
