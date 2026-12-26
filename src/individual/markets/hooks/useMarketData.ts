import { useQuery } from "@tanstack/react-query";
import { fetchMarketData } from "../api";
import { TICKER_CONFIGS, TICKER_ORDER } from "../config/tickers";
import type { Ticker } from "../types";

const REFRESH_MS = 5 * 60_000;

/** The latest market data, refreshed while the page is open. */
export function useMarketData() {
  const query = useQuery({ queryKey: ["markets"], queryFn: fetchMarketData, staleTime: 60_000, refetchInterval: REFRESH_MS });
  const tickers: Ticker[] = TICKER_ORDER.map((id) => ({ ...TICKER_CONFIGS[id], reading: query.data?.readings[id] ?? null }));
  return { query, tickers };
}
