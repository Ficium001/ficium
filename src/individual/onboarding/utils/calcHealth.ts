import type { DossierInput } from "@/individual/onboarding/types/dossier";

// The health SCORE is not computed here. There is one formula, in the database
// (public.compute_client_scores); the onboarding screen asks it for a live
// preview and the stored score is derived from the saved rows. This file only
// sums the form for display and turns a score into a label.

export type HealthResult = {
  /** null until the database has returned a score. */
  score:          number | null;
  colour:         string;
  label:          string;
  insight:        string;
  /** Monthly repayments as a percentage of monthly income. */
  dti:            number;
  totalIncome:    number;
  totalAssets:    number;
  totalDebt:      number;
  netWorth:       number;
  totalRepayment: number;
};

const n = (v: unknown) => Number(v) || 0;

/** Totals from a possibly half-filled form, in rupees. `rate`: rupees for one unit of the currency of the main income. */
export function summarise(data: Partial<DossierInput>, rate = 1) {
  const totalIncome = Math.round(n(data.monthlyIncome) * rate) + n(data.additionalIncome);
  const totalAssets = [
    data.savings, data.investments, data.propertyValue,
    data.vehicleValue, data.businessAssets, data.otherAssets,
  ].reduce<number>((s, v) => s + n(v), 0);
  const loans = data.hasExistingLoans ? (data.loans ?? []) : [];
  const totalDebt      = loans.reduce<number>((s, l) => s + n(l.outstandingAmount), 0);
  const totalRepayment = loans.reduce<number>((s, l) => s + n(l.monthlyRepayment), 0);
  return {
    totalIncome, totalAssets, totalDebt, totalRepayment,
    netWorth: totalAssets - totalDebt,
    dti: totalIncome > 0 ? (totalRepayment / totalIncome) * 100 : 0,
  };
}

/** Label and colour for a score from the database. */
export function presentScore(score: number | null) {
  if (score == null) {
    return { score, colour: "var(--color-fg-subtle)", label: "Getting started", insight: "Add your income to see your score." };
  }
  if (score >= 80) return { score, colour: "var(--color-success-bright)", label: "Excellent", insight: "A strong profile." };
  if (score >= 60) return { score, colour: "var(--color-brand-2)", label: "Strong",    insight: "A good profile. Less debt or more savings would lift it." };
  if (score >= 40) return { score, colour: "var(--color-warning-bright)", label: "Good",      insight: "A fair profile. Less debt or more savings would lift it." };
  if (score >= 20) return { score, colour: "var(--color-warning-orange)", label: "Fair",      insight: "Reducing debt will lift this fastest." };
  return              { score, colour: "var(--color-danger-bright)", label: "Weak",      insight: "Paying down debt and saving a little each month will lift this." };
}

export function calcHealth(data: Partial<DossierInput>, score: number | null, rate = 1): HealthResult {
  return { ...summarise(data, rate), ...presentScore(score) };
}
