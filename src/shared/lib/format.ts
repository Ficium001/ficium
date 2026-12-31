import { homeCurrency, homeSign, locale } from "@/shared/settings/home";
// =============================================================
// Ficium — Shared formatting utilities
// Single source of truth for all display-formatting helpers.
// Previously duplicated across:
//   - src/individual/dashboard/api/profile.ts
//   - src/individual/dashboard/components/profile/ProfileComponents.tsx
//   - src/individual/onboarding/components/dossier/DossierShared.tsx
//   - src/individual/requests/api/requests.ts
//   - src/institution/lib/utils.ts
// =============================================================

/**
 * An amount in the client's home currency.
 * e.g. 250000 → "Rs 250,000", or "KES 250,000" in Kenya
 */
export function formatHome(amount: number): string {
  return `${homeSign()} ${Number(amount).toLocaleString(locale())}`;
}

export { formatProductType } from "./productType";

/**
 * Format a rate (0.0875) to a percentage string "8.75%"
 */
export function formatRate(rate: number | null | undefined): string {
  if (rate == null) return "—";
  return (rate * 100).toFixed(2) + "%";
}

/**
 * Format a generic currency amount.
 * e.g. formatAmount(5000) → "MUR 5,000"
 */
export function formatAmount(amount: number | null | undefined, currency = homeCurrency()): string {
  if (amount == null) return "—";
  return `${currency} ${Number(amount).toLocaleString(locale())}`;
}

/** Months in words: 240 is "20 years", 18 is "18 months". */
export function formatTerm(months: number): string {
  const [n, unit] = months % 12 === 0 ? [months / 12, "year"] : [months, "month"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * Return a human-readable relative time string.
 * e.g. "3h ago", "in 2d"
 */
export function formatDistanceToNow(dateStr: string): string {
  const date    = new Date(dateStr);
  const now     = new Date();
  const diff    = date.getTime() - now.getTime();
  const abs     = Math.abs(diff);
  const past    = diff < 0;
  const minutes = Math.floor(abs / 60_000);
  const hours   = Math.floor(abs / 3_600_000);
  const days    = Math.floor(abs / 86_400_000);

  let label: string;
  if (minutes < 1)   label = "just now";
  else if (minutes < 60) label = `${minutes}m`;
  else if (hours < 24)   label = `${hours}h`;
  else                   label = `${days}d`;

  if (label === "just now") return label;
  return past ? `${label} ago` : `in ${label}`;
}

