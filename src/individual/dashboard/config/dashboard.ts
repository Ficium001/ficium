import { TrendingUp, CheckCircle2, AlertTriangle } from "lucide-react";
import type { ElementType } from "react";

// ── Insight shape ─────────────────────────────────────────────────────────────
export type InsightItem = {
  icon:  ElementType;
  color: string;
  bg:    string;
  text:  string;
  type:  "positive" | "info" | "warning";
};

// ── Static fallbacks shown while intelligence loads ───────────────────────────
// ── Static fallbacks — shown only on a true cold start (zero live
//    marketplace data anywhere), so copy stays generic/educational
//    rather than implying financial analysis Ficium isn't doing. ───────────────
export const FALLBACK_INSIGHTS: InsightItem[] = [
  {
    icon:  TrendingUp,
    color: "var(--color-success)",
    bg:    "color-mix(in srgb, var(--color-success) 12%, transparent)",
    text:  "Providers compete when you post a request — you don't have to shop around",
    type:  "positive",
  },
  {
    icon:  CheckCircle2,
    color: "var(--color-primary)",
    bg:    "color-mix(in srgb, var(--color-primary) 12%, transparent)",
    text:  "A verified profile gets you offers faster — complete your KYC to start",
    type:  "info",
  },
  {
    icon:  AlertTriangle,
    color: "var(--color-warning)",
    bg:    "color-mix(in srgb, var(--color-warning) 12%, transparent)",
    text:  "Already have a loan elsewhere? Compare it against live market rates",
    type:  "warning",
  },
];

// ── Greeting ──────────────────────────────────────────────────────────────────
export function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

// ── Formatting ────────────────────────────────────────────────────────────────
export function formatAmount(n: number): string {
  if (n === 0) return "0";
  return new Intl.NumberFormat("en-IN").format(n);
}

export function healthLabel(score: number | null): { label: string; color: string } {
  if (score == null)  return { label: "—",    color: "var(--color-fg-subtle)"    };
  if (score >= 70)    return { label: "Good", color: "var(--color-success)" };
  if (score >= 50)    return { label: "Fair", color: "var(--color-warning)" };
  return                     { label: "Low",  color: "var(--color-danger)" };
}
