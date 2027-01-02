/**
 * The financial profile: read for editing, and saved. Each fact goes to the one table that owns it;
 * the database works out every other copy, and the scores. Scores are never accepted from outside.
 */
import { z } from "zod";
import { writeDown } from "./audit.js";
import { got, operation } from "./kernel.js";

const money = z.number().min(-1e13).max(1e13);
const count = z.number().int().min(0).max(1_000_000);
const words = z.string().max(500);
const currency = z.string().regex(/^[A-Z]{3}$/);

const employment = z.object({
  employerName: words, industry: words, jobTitle: words, yearsOfEmployment: money, employmentType: words,
  workEmail: words, employerAddress: words, businessName: words, brnNumber: words, yearsInBusiness: money,
  averageMonthlyRevenue: money, businessAddress: words, taxRegistrationNumber: words, companyType: words,
  numberOfEmployees: count, annualRevenue: money, primaryProfession: words, primaryClientsRegion: words,
  portfolioWebsite: words, pensionIncome: money, otherIncomeSources: words, institutionName: words,
  sponsorType: words, monthlyAllowance: money, partTimeEmployment: z.boolean(),
}).partial();

const debts = z.array(z.object({
  loanType: z.enum(["personal", "mortgage", "vehicle", "business", "credit_card", "other"]),
  outstandingAmount: money, monthlyRepayment: money, bankName: words, remainingMonths: count.optional(),
})).max(50);
const debtRows = (loans: z.infer<typeof debts>) => loans.map((l) => ({
  loan_type: l.loanType, outstanding_amount: l.outstandingAmount, monthly_repayment: l.monthlyRepayment,
  bank_name: l.bankName, remaining_months: l.remainingMonths ?? null,
}));

const profile = z.object({
  employmentStatus: z.enum(["employed", "self_employed", "business_owner", "freelance", "retired", "student", "unemployed"]),
  monthlyIncome: money,
  /** What monthlyIncome is in. Not said: their home currency, which is what the database keeps it in. */
  incomeCurrency: currency.optional(),
  additionalIncome: money,
  dependants: count.optional(),
  employmentDetails: employment,
  assets: z.object({
    savings: money, investments: money, propertyValue: money, vehicleValue: money, businessAssets: money, otherAssets: money,
  }),
  hasExistingLoans: z.boolean(),
  loans: debts,
  compliance: z.object({
    sourceOfWealth: words.optional(), sourceOfWealthOther: words.optional(), isPep: z.boolean(), pepDetails: z.string().max(2000).optional(),
    taxResidency: words, missedRepayments: z.boolean(), blacklisted: z.boolean(), bankruptcy: z.boolean(), legalDisputes: z.boolean(),
  }),
});

export const dossier = [
  operation({
    method: "GET", path: "/dossier",
    run: async ({ db, me }) => {
      const [main, job, loans, compliance, assets, accounts, holdings] = await Promise.all([
        db.from("client_dossier").select("employment_status, monthly_income, income_currency, income_amount, additional_income, dependants").eq("client_id", me).maybeSingle(),
        db.from("employment_details").select([
          "employer_name", "industry", "job_title", "years_of_employment", "employment_type", "work_email", "business_name", "brn_number",
          "years_in_business", "average_monthly_revenue", "tax_registration_number", "company_type", "number_of_employees", "annual_revenue",
          "primary_profession", "primary_clients_region", "pension_income", "other_income_sources", "institution_name", "sponsor_type",
          "monthly_allowance",
        ].join(", ")).eq("user_id", me).maybeSingle(),
        db.from("client_loan_details").select("loan_type, outstanding_amount, monthly_repayment, bank_name, remaining_months").eq("client_id", me),
        db.from("compliance_details")
          .select("source_of_wealth, source_of_wealth_other, is_pep, pep_details, tax_residency, missed_repayments, blacklisted, bankruptcy, legal_disputes")
          .eq("user_id", me).maybeSingle(),
        db.from("client_financial_snapshot")
          .select("cash_savings, investments_value, property_value, vehicle_value, business_assets, other_assets").eq("client_id", me).maybeSingle(),
        db.rpc("finance_accounts_summary", { p_reporting_currency: null }),
        db.rpc("finance_holdings_summary", { p_reporting_currency: null }),
      ]);
      return {
        dossier: got(main), employment: got(job), loans: got(loans), compliance: got(compliance), assets: got(assets),
        // What the borrower listed one by one elsewhere: those totals are not edited in the profile.
        itemised: { accounts: (accounts.data?.length ?? 0) > 0, holdings: (holdings.data?.length ?? 0) > 0 },
      };
    },
  }),

  operation({
    method: "PATCH", path: "/dossier", input: profile,
    run: async ({ db, me, device, ip, input }) => {
      const before = got(await db.from("client_dossier").select("client_id").eq("client_id", me).maybeSingle());

      const inHome = !input.incomeCurrency || input.monthlyIncome <= 0;
      got(await db.from("client_dossier").upsert({
        client_id: me, employment_status: input.employmentStatus, monthly_income: inHome ? input.monthlyIncome : null,
        income_currency: inHome ? null : input.incomeCurrency, income_amount: inHome ? null : input.monthlyIncome,
        additional_income: input.additionalIncome, dependants: input.dependants ?? 0, updated_at: new Date().toISOString(),
        // Saving the whole profile says the income in it is right (migration income_first).
        income_confirmed_at: input.monthlyIncome > 0 ? new Date().toISOString() : null,
      }, { onConflict: "client_id" }));

      const e = input.employmentDetails;
      got(await db.from("employment_details").upsert({
        user_id: me, employer_name: e.employerName ?? null, industry: e.industry ?? null, job_title: e.jobTitle ?? null,
        years_of_employment: e.yearsOfEmployment ?? null, employment_type: e.employmentType ?? null, work_email: e.workEmail ?? null,
        employer_address: e.employerAddress ?? null, business_name: e.businessName ?? null, brn_number: e.brnNumber ?? null,
        years_in_business: e.yearsInBusiness ?? null, average_monthly_revenue: e.averageMonthlyRevenue ?? null,
        business_address: e.businessAddress ?? null, tax_registration_number: e.taxRegistrationNumber ?? null,
        company_type: e.companyType ?? null, number_of_employees: e.numberOfEmployees ?? null, annual_revenue: e.annualRevenue ?? null,
        primary_profession: e.primaryProfession ?? null, primary_clients_region: e.primaryClientsRegion ?? null,
        portfolio_website: e.portfolioWebsite ?? null, pension_income: e.pensionIncome ?? null,
        other_income_sources: e.otherIncomeSources ?? null, institution_name: e.institutionName ?? null, sponsor_type: e.sponsorType ?? null,
        monthly_allowance: e.monthlyAllowance ?? null, part_time_employment: e.partTimeEmployment ?? false,
      }, { onConflict: "user_id" }));

      // All loans in one transaction: a failure in between once left borrowers with none, and wrong scores.
      got(await db.rpc("replace_client_loans", {
        p_loans: input.hasExistingLoans ? debtRows(input.loans) : [],
      }));

      const c = input.compliance;
      got(await db.from("compliance_details").upsert({
        user_id: me, source_of_wealth: c.sourceOfWealth ?? null, source_of_wealth_other: c.sourceOfWealthOther ?? null, is_pep: c.isPep,
        pep_details: c.pepDetails ?? null, tax_residency: c.taxResidency, missed_repayments: c.missedRepayments,
        blacklisted: c.blacklisted, bankruptcy: c.bankruptcy, legal_disputes: c.legalDisputes,
      }, { onConflict: "user_id" }));

      const a = input.assets;
      got(await db.from("client_financial_snapshot").upsert({
        client_id: me, cash_savings: a.savings, investments_value: a.investments, property_value: a.propertyValue,
        vehicle_value: a.vehicleValue, business_assets: a.businessAssets, other_assets: a.otherAssets,
      }, { onConflict: "client_id" }));

      const scores = got(await db.from("client_dossier").select("health_score, risk_score, affordability_score").eq("client_id", me).maybeSingle());
      await writeDown({ db, me, device, ip }, {
        event: before ? "financial_profile_updated" : "financial_profile_created", resource: { type: "client_dossier", id: me },
      });
      return scores;
    },
  }),

  // Income and debts out of the same profile, confirmed before a loan request. Without loans: they are as they were.
  operation({ method: "GET", path: "/income", run: async ({ db }) => got(await db.rpc("my_income")) }),
  operation({
    method: "POST", path: "/income",
    input: z.object({ work: words, income: money, currency: currency.optional(), years: money.nullable(), loans: debts.optional() }),
    run: async ({ db, me, device, ip, input }) => {
      const saved = got(await db.rpc("save_my_income", {
        p_work: input.work, p_income: input.income, p_years: input.years, p_loans: input.loans ? debtRows(input.loans) : null, p_currency: input.currency ?? null,
      }));
      await writeDown({ db, me, device, ip }, { event: "financial_profile_updated", resource: { type: "client_dossier", id: me } });
      return saved;
    },
  }),
  // What banks would read about the borrower with this request: worked out by the function that sends it.
  operation({
    method: "POST", path: "/income/preview",
    input: z.object({ productType: z.string().regex(/^[a-z_]{2,40}$/), amount: z.number().positive().max(1e12), termMonths: z.number().int().min(1).max(1200) }),
    run: async ({ db, input }) => got(await db.rpc("income_preview", {
      p_product_type: input.productType, p_amount: input.amount, p_term_months: input.termMonths,
    })),
  }),

  // The live preview while the form is filled in: the formula the database stores with, on what was typed.
  operation({
    method: "POST", path: "/dossier/preview",
    input: z.object({
      income: money, employmentStatus: words.optional(), netWorth: money, totalAssets: money, monthlyRepayment: money,
      annualRevenue: money.optional(), isPep: z.boolean().optional(), bankruptcy: z.boolean().optional(), blacklisted: z.boolean().optional(),
      missedRepayments: z.boolean().optional(), legalDisputes: z.boolean().optional(),
    }),
    run: async ({ db, input: p }) => got(await db.rpc("preview_my_scores", {
      p: {
        income: p.income, employment_status: p.employmentStatus ?? null, net_worth: p.netWorth, total_assets: p.totalAssets,
        monthly_repayment: p.monthlyRepayment, annual_revenue: p.annualRevenue ?? 0, is_pep: !!p.isPep, bankruptcy: !!p.bankruptcy,
        blacklisted: !!p.blacklisted, missed_repayments: !!p.missedRepayments, legal_disputes: !!p.legalDisputes,
      },
    })),
  }),
];
