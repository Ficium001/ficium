import { beforeEach, describe, expect, it, vi } from "vitest";

// What our server does with a saved profile is tested on a real database (server/v1.db.test.ts):
// one table per fact, scores worked out there, all loans replaced at once. Here: what the app sends
// and how the editor opens.

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("@/shared/lib/api", () => ({ api }));

import { submitDossier, getDossier, type DossierInput } from "./dossier";

const input: DossierInput = {
  employmentStatus: "employed", monthlyIncome: 80000, incomeCurrency: "MUR", additionalIncome: 5000, dependants: 1,
  employmentDetails: { employerName: "Acme", jobTitle: "Analyst", employmentType: "permanent", annualRevenue: 0 },
  assets: { savings: 100000, investments: 50000, propertyValue: 4000000, vehicleValue: 300000, businessAssets: 70000, otherAssets: 20000 },
  hasExistingLoans: true,
  loans: [{ loanType: "mortgage", outstandingAmount: 2000000, monthlyRepayment: 15000, bankName: "MCB" }],
  compliance: { isPep: false, taxResidency: "MU", sourceOfWealth: "salary", missedRepayments: false, blacklisted: false, bankruptcy: false, legalDisputes: false },
};

describe("submitDossier", () => {
  beforeEach(() => { api.patch.mockReset(); });

  it("sends what the client declared and returns the scores the database computed", async () => {
    api.patch.mockResolvedValue({ data: { health_score: 71, risk_score: 38, affordability_score: 66 }, error: null });
    expect(await submitDossier(input)).toEqual({ ok: true, healthScore: 71, riskScore: 38, affordabilityScore: 66 });
    expect(api.patch).toHaveBeenCalledWith("/dossier", input);
  });

  it("reports a failure", async () => {
    api.patch.mockResolvedValue({ data: null, error: { message: "Some of these details aren't valid.", code: "NOT_VALID" } });
    expect(await submitDossier(input)).toEqual({ ok: false, error: "Some of these details aren't valid." });
  });
});

describe("getDossier — the editor opens with the saved profile", () => {
  const nothing = { dossier: null, employment: null, loans: [], compliance: null, assets: null, itemised: { accounts: false, holdings: false } };
  const saved = (data: object) => api.get.mockResolvedValue({ data: { ...nothing, ...data }, error: null });

  it("reports no saved profile for a new client", async () => {
    saved({});
    const d = await getDossier();
    expect(d.exists).toBe(false);
    expect(d.values).toEqual({});
  });

  it("maps every saved table back onto the form", async () => {
    saved({
      dossier: { employment_status: "employed", monthly_income: 80000, additional_income: 5000, dependants: 2 },
      employment: { employer_name: "Acme", job_title: "Analyst", employment_type: "permanent", years_of_employment: 4 },
      loans: [{ loan_type: "mortgage", outstanding_amount: "2000000", monthly_repayment: "15000", bank_name: "MCB", remaining_months: 120 }],
      compliance: { source_of_wealth: "salary", is_pep: true, pep_details: "Board member", tax_residency: "MU", missed_repayments: true },
      assets: { cash_savings: 100000, investments_value: 0, property_value: 4000000, vehicle_value: 0, business_assets: 70000, other_assets: 0 },
    });
    const d = await getDossier();
    expect(d.exists).toBe(true);
    expect(d.values).toMatchObject({
      employmentStatus: "employed", monthlyIncome: 80000, incomeCurrency: "MUR", additionalIncome: 5000, dependants: 2,
      employerName: "Acme", jobTitle: "Analyst", employmentType: "permanent", yearsOfEmployment: 4,
      savings: 100000, propertyValue: 4000000, businessAssets: 70000,
      hasExistingLoans: true,
      loans: [{ loanType: "mortgage", outstandingAmount: 2000000, monthlyRepayment: 15000, bankName: "MCB", remainingMonths: 120 }],
      sourceOfWealth: "salary", isPep: true, pepDetails: "Board member", taxResidency: "MU", missedRepayments: true,
    });
  });

  it("flags savings and investments kept in Accounts so the form does not edit them", async () => {
    saved({ dossier: { employment_status: "employed", monthly_income: 1 }, itemised: { accounts: true, holdings: false } });
    expect((await getDossier()).itemised).toEqual({ accounts: true, holdings: false });
  });

  it("does not open an empty form over a saved profile it couldn't read", async () => {
    api.get.mockResolvedValue({ data: null, error: { message: "Something went wrong.", code: "DATABASE" } });
    await expect(getDossier()).rejects.toThrow("Something went wrong.");
  });
});
