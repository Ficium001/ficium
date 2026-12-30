import { api } from "@/shared/lib/api";
import type { DossierInput as DossierFormValues } from "@/individual/onboarding/types/dossier";
import { homeCurrency } from "@/shared/settings/home";

// ─────────────────────────────────────────────────────────────────────────────
// Financial profile ("dossier") — read for editing, and save.
//
// Our API writes each fact to the one table that owns it (api/_v1/dossier.ts)
// and the database derives every other copy. Health, risk and affordability
// scores are computed there too, and never sent from here: a client cannot set
// their own risk tier.
// ─────────────────────────────────────────────────────────────────────────────

type EmploymentStatus =
  | "employed" | "self_employed" | "business_owner" | "freelance"
  | "retired" | "student" | "unemployed";

type LoanType =
  | "personal" | "mortgage" | "vehicle" | "business" | "credit_card" | "other";

type SourceOfWealth =
  | "salary" | "business" | "investments" | "inheritance"
  | "property" | "savings" | "other";

type EmploymentDetails = {
  employerName?: string; industry?: string; jobTitle?: string;
  yearsOfEmployment?: number; employmentType?: "permanent" | "contract" | "temporary";
  workEmail?: string; employerAddress?: string; businessName?: string;
  brnNumber?: string; yearsInBusiness?: number; averageMonthlyRevenue?: number;
  businessAddress?: string; taxRegistrationNumber?: string; companyType?: string;
  numberOfEmployees?: number; annualRevenue?: number; primaryProfession?: string;
  primaryClientsRegion?: string; portfolioWebsite?: string; pensionIncome?: number;
  otherIncomeSources?: string; institutionName?: string;
  sponsorType?: "parents" | "self" | "scholarship" | "employer" | "other";
  monthlyAllowance?: number; partTimeEmployment?: boolean;
};

type AssetDetails = {
  savings: number; investments: number; propertyValue: number;
  vehicleValue: number; businessAssets: number; otherAssets: number;
};

type LoanEntry = {
  loanType: LoanType; outstandingAmount: number; monthlyRepayment: number;
  bankName: string; remainingMonths?: number;
};

type ComplianceDetails = {
  sourceOfWealth?: SourceOfWealth; sourceOfWealthOther?: string; isPep: boolean;
  pepDetails?: string; taxResidency: string; missedRepayments: boolean;
  blacklisted: boolean; bankruptcy: boolean; legalDisputes: boolean;
};

export type DossierInput = {
  employmentStatus: EmploymentStatus; monthlyIncome: number; incomeCurrency: string; additionalIncome: number; dependants?: number;
  employmentDetails: EmploymentDetails; assets: AssetDetails;
  hasExistingLoans: boolean; loans: LoanEntry[]; compliance: ComplianceDetails;
};

type Scores = { healthScore: number | null; riskScore: number | null; affordabilityScore: number | null };

export type DossierResult =
  | ({ ok: true } & Scores)
  | { ok: false; error: string };

/** What the client has itemised elsewhere; those asset figures are not edited here. */
type Itemised = { accounts: boolean; holdings: boolean };

export type LoadedDossier = {
  /** true when the client has saved a profile before. */
  exists:   boolean;
  values:   Partial<DossierFormValues>;
  itemised: Itemised;
};

const num = (v: unknown): number => (v == null ? 0 : Number(v) || 0);
const opt = (v: unknown): number | undefined => (v == null ? undefined : Number(v));
const str = (v: unknown): string => (v == null ? "" : String(v));

type Row = Record<string, unknown>;
type SavedDossier = {
  dossier: Row | null; employment: Row | null; loans: Row[]; compliance: Row | null; assets: Row | null; itemised: Itemised;
};

/** The saved profile, shaped as the form's values, so it can be edited in place. */
export async function getDossier(): Promise<LoadedDossier> {
  const { data, error } = await api.get<SavedDossier>("/dossier");
  if (error) throw new Error(error.message);

  const { dossier: d, compliance: c, loans: loanRows, itemised } = data;
  const e = data.employment ?? {};
  const s = data.assets ?? {};
  if (!d) return { exists: false, values: {}, itemised };

  return {
    exists: true,
    itemised,
    values: {
      employmentStatus:      d.employment_status as DossierFormValues["employmentStatus"],
      monthlyIncome:         num(d.income_amount ?? d.monthly_income),
      incomeCurrency:        str(d.income_currency) || homeCurrency(),
      additionalIncome:      num(d.additional_income),
      dependants:            num(d.dependants),
      employerName:          str(e.employer_name),
      industry:              str(e.industry),
      jobTitle:              str(e.job_title),
      yearsOfEmployment:     opt(e.years_of_employment),
      employmentType:        (e.employment_type as DossierFormValues["employmentType"]) ?? undefined,
      workEmail:             str(e.work_email),
      businessName:          str(e.business_name),
      brnNumber:             str(e.brn_number),
      yearsInBusiness:       opt(e.years_in_business),
      averageMonthlyRevenue: opt(e.average_monthly_revenue),
      taxRegistrationNumber: str(e.tax_registration_number),
      companyType:           str(e.company_type),
      numberOfEmployees:     opt(e.number_of_employees),
      annualRevenue:         opt(e.annual_revenue),
      primaryProfession:     str(e.primary_profession),
      primaryClientsRegion:  str(e.primary_clients_region),
      pensionIncome:         opt(e.pension_income),
      otherIncomeSources:    str(e.other_income_sources),
      institutionName:       str(e.institution_name),
      sponsorType:           (e.sponsor_type as DossierFormValues["sponsorType"]) ?? undefined,
      monthlyAllowance:      opt(e.monthly_allowance),
      savings:               num(s.cash_savings),
      investments:           num(s.investments_value),
      propertyValue:         num(s.property_value),
      vehicleValue:          num(s.vehicle_value),
      businessAssets:        num(s.business_assets),
      otherAssets:           num(s.other_assets),
      hasExistingLoans:      loanRows.length > 0,
      loans: loanRows.map((l) => ({
        loanType:          l.loan_type as LoanType,
        outstandingAmount: num(l.outstanding_amount),
        monthlyRepayment:  num(l.monthly_repayment),
        bankName:          str(l.bank_name),
        remainingMonths:   opt(l.remaining_months),
      })),
      sourceOfWealth:      (c?.source_of_wealth as DossierFormValues["sourceOfWealth"]) ?? undefined,
      sourceOfWealthOther: str(c?.source_of_wealth_other),
      isPep:               Boolean(c?.is_pep),
      pepDetails:          str(c?.pep_details),
      taxResidency:        str(c?.tax_residency) || "MU",
      missedRepayments:    Boolean(c?.missed_repayments),
      blacklisted:         Boolean(c?.blacklisted),
      bankruptcy:          Boolean(c?.bankruptcy),
      legalDisputes:       Boolean(c?.legal_disputes),
    },
  };
}

/** Live preview from the same formula the database stores. Pure: reads no tables. */
export async function previewScores(p: {
  income: number; employmentStatus?: string; netWorth: number; totalAssets: number;
  monthlyRepayment: number; annualRevenue?: number; isPep?: boolean; bankruptcy?: boolean;
  blacklisted?: boolean; missedRepayments?: boolean; legalDisputes?: boolean;
}): Promise<number | null> {
  const { data } = await api.post<{ health_score: number | null } | null>("/dossier/preview", p);
  const score = Number(data?.health_score ?? NaN);
  return Number.isFinite(score) ? score : null;
}

/** Saves the whole profile, and answers with the scores the database worked out. */
export async function submitDossier(input: DossierInput): Promise<DossierResult> {
  const { data, error } = await api.patch<{ health_score: number | null; risk_score: number | null; affordability_score: number | null } | null>("/dossier", input);
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    healthScore:        data?.health_score ?? null,
    riskScore:          data?.risk_score ?? null,
    affordabilityScore: data?.affordability_score ?? null,
  };
}
