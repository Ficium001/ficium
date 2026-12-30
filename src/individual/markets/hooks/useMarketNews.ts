import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchMarketNews } from "../api";
import { rankNews } from "../lib/ranking";
import { DEFAULT_MARKET_PREFERENCES, type MarketPreferences } from "../types";

/**
 * Headlines and stories, fetched together. The headlines are ranked here against the client's preferences
 * (lib/ranking), so changing a preference re-orders them at once, with no call.
 */
export function useMarketNews(preferences: MarketPreferences = DEFAULT_MARKET_PREFERENCES) {
  const query = useQuery({ queryKey: ["markets", "news"], queryFn: fetchMarketNews });
  const items = query.data?.items;
  const { ranked, forYouIds } = useMemo(() => rankNews(items ?? [], preferences), [items, preferences]);
  return {
    query,
    /** Most relevant to this client first. */
    news: ranked,
    /** The ones that match their saved preferences. */
    forYouIds,
    stories: query.data?.stories ?? [],
  };
}
