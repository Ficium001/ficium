import { api, need } from "@/shared/lib/api";
import { homeCurrency } from "@/shared/settings/home";

type ProfileCompletion = {
  accountCreated: boolean; kycVerified: boolean; proofOfAddressDone: boolean;
  financialProfileDone: boolean; sourceOfWealthDone: boolean; percent: number;
};

type ProfileScores = {
  healthScore: number | null; riskScore: number | null; affordabilityScore: number | null;
};

type ProfileCore = {
  userId: string; email: string; fullName: string | null; firstName: string | null;
  kycStatus: "pending" | "pending_review" | "under_review" | "verified" | "rejected"; employmentStatus: string | null;
  /** In rupees; incomeAmount is the pay in incomeCurrency when that is another currency. */
  monthlyIncome: number | null; incomeCurrency: string; incomeAmount: number | null; totalNetWorth: number | null;
  hasExistingLoans: boolean; isPep: boolean; eddRequired: boolean;
  addressLine1: string | null; city: string | null; country: string | null;
};

export type ProfileSummary = ProfileCore & ProfileScores & {
  completion: ProfileCompletion;
  hasDossier: boolean;
};

type ProfileRow = {
  user_id: string; email: string; full_name: string | null; first_name: string | null; kyc_status: ProfileCore["kycStatus"];
  kyc_verified: boolean | null; proof_of_address_done: boolean | null; financial_profile_done: boolean | null;
  source_of_wealth_done: boolean | null; completion_percent: number | null;
  address_line_1: string | null; city: string | null; country: string | null; employment_status: string | null;
  monthly_income: number | null; income_currency?: string | null; income_amount?: number | null; total_net_worth: number | null; has_existing_loans: boolean | null; is_pep: boolean | null;
  enhanced_due_diligence_required: boolean | null;
  health_score: number | null; risk_score: number | null; affordability_score: number | null;
};

export async function getProfileSummary(): Promise<ProfileSummary | null> {
  const data = need(await api.get<ProfileRow | null>("/profile"));
  if (!data) return null;

  const completion: ProfileCompletion = {
    accountCreated: true,
    kycVerified: data.kyc_verified ?? false,
    proofOfAddressDone: data.proof_of_address_done ?? false,
    financialProfileDone: data.financial_profile_done ?? false,
    sourceOfWealthDone: data.source_of_wealth_done ?? false,
    percent: data.completion_percent ?? 20,
  };

  return {
    userId: data.user_id, email: data.email, fullName: data.full_name,
    firstName: data.first_name, kycStatus: data.kyc_status,
    addressLine1: data.address_line_1 ?? null, city: data.city ?? null,
    country: data.country ?? null, employmentStatus: data.employment_status ?? null,
    monthlyIncome: data.monthly_income ?? null, incomeCurrency: data.income_currency ?? homeCurrency(), incomeAmount: data.income_amount ?? null, totalNetWorth: data.total_net_worth ?? null,
    hasExistingLoans: data.has_existing_loans ?? false, isPep: data.is_pep ?? false,
    eddRequired: data.enhanced_due_diligence_required ?? false,
    healthScore: data.health_score ?? null, riskScore: data.risk_score ?? null,
    affordabilityScore: data.affordability_score ?? null,
    completion, hasDossier: data.financial_profile_done ?? false,
  };
}

export type NextAction = {
  id: string; label: string; description: string;
  href: string; priority: "high" | "medium" | "low"; done: boolean;
};

export function computeNextActions(p: ProfileSummary): NextAction[] {
  return [
    { id: "kyc", label: "Verify your identity",
      description: "Upload your ID and selfie so banks can trust your requests.",
      href: "/onboarding/kyc", priority: "high" as const, done: p.completion.kycVerified },
    { id: "proof_of_address", label: "Add proof of address",
      description: "A utility bill or bank statement dated within 3 months.",
      href: "/onboarding/kyc", priority: "high" as const, done: p.completion.proofOfAddressDone },
    { id: "financial_profile", label: "Complete your financial profile",
      description: "Help banks understand your income, assets and obligations.",
      href: "/onboarding/dossier", priority: "high" as const, done: p.completion.financialProfileDone },
    { id: "source_of_wealth", label: "Declare source of wealth",
      description: "Required for compliance and better bid quality.",
      href: "/onboarding/dossier", priority: "medium" as const, done: p.completion.sourceOfWealthDone },
  ].filter((a) => !a.done);
}

export function computeBankReadiness(p: ProfileSummary): number {
  let score = 0;
  if (p.completion.kycVerified) score += 25;
  if (p.completion.proofOfAddressDone) score += 15;
  if (p.completion.financialProfileDone) score += 25;
  if (p.completion.sourceOfWealthDone) score += 10;
  if (p.healthScore !== null) score += Math.round((p.healthScore / 100) * 25);
  return Math.min(100, score);
}

