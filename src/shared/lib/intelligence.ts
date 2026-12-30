// =============================================================
// Ficium Intelligence — frontend hook + cache
// Fetches market intelligence from /api/intelligence and makes
// it available to Claude prompts across the app.
// =============================================================
import { apiFetch } from "./apiClient";
import { useState, useEffect, useRef } from "react";
import type { FiciumIntelligence } from "@/shared/lib/intelligence-types";

export type { FiciumIntelligence };

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

// Module-level cache so we don't re-fetch on every component mount
let _cache: { data: FiciumIntelligence; ts: number } | null = null;

async function fetchIntelligence(): Promise<FiciumIntelligence> {
  if (_cache && Date.now() - _cache.ts < CACHE_TTL_MS) return _cache.data;
  const res  = await apiFetch("/api/intelligence");
  const data = (await res.json()) as FiciumIntelligence;
  _cache = { data, ts: Date.now() };
  return data;
}

// ── React hook ────────────────────────────────────────────────
export function useIntelligence() {
  const [intel, setIntel]     = useState<FiciumIntelligence | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    fetchIntelligence()
      .then((d) => { if (mounted.current) setIntel(d); })
      .catch(() => { /* degrade gracefully */ });
    return () => { mounted.current = false; };
  }, []);

  return { intel };
}
