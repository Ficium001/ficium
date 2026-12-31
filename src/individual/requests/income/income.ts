/** @module requests/income: the income and debts in the client's profile, confirmed before a loan request, and what banks read about them. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, need } from "@/shared/lib/api";
import { monthlyRepayment } from "@/shared/lib/finance";
import type { CatalogProduct } from "../catalog/types";

/** Products banks price on an income. The database holds the same list and has the last word (income_first). */
const INSTALMENTS = ["personal_loan", "mortgage", "leasing", "sme_loan", "business_loan"];
export const needsIncome = (productType: string) => INSTALMENTS.includes(productType) || productType === "credit_card" || productType === "overdraft";

export interface Debt { loan_type: string | null; bank_name: string | null; outstanding_amount: number | null; monthly_repayment: number | null; remaining_months: number | null }
export interface Income {
  work: string | null; /** In rupees. */ income: number | null; years: number | null;
  /** The pay as the client says it. */
  income_currency: string; income_amount: number | null;
  loans: Debt[];
  confirmed_at: string | null;
  /** Confirmed in the last 3 months: nothing to ask. */
  current: boolean;
}
export interface IncomeInput { work: string; /** In `currency`. */ income: number; currency: string; years: number | null;
  /** Left out when the client only confirms: the debts stay as they are. */
  loans?: { loanType: string; bankName: string; outstandingAmount: number; monthlyRepayment: number; remainingMonths?: number }[];
}
export interface Ask { productType: string; amount: number; termMonths: number }
/** The figures banks get, by the name they travel under (contract, request.published phase 1). */
export type Seen = Record<string, unknown>;

const KEY = ["my-income"];

export const useIncome = (on: boolean) => useQuery({ queryKey: KEY, queryFn: async () => need(await api.get<Income>("/income")), enabled: on, staleTime: 60_000 });

export const useSeen = (ask: Ask, on: boolean) => useQuery({
  queryKey: [...KEY, "seen", ask], queryFn: async () => need(await api.post<Seen>("/income/preview", ask)), enabled: on,
});

export function useSaveIncome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: IncomeInput) => need(await api.post<Income>("/income", input)),
    onSuccess: (saved) => {
      qc.setQueryData(KEY, saved);
      void qc.invalidateQueries({ queryKey: [...KEY, "seen"] });
      // The same facts as the profile, Money and the scores.
      for (const key of [["dossier"], ["profile"], ["financial_snapshot"]]) void qc.invalidateQueries({ queryKey: key });
    },
  });
}

/** Whole percent of the income that goes to loans with this one, or null when it can't be said. */
export function shareWith(ask: Ask, income: number, repayments: number, ratePct: number): { percent: number; monthly: number } | null {
  if (!INSTALMENTS.includes(ask.productType) || !(income > 0)) return null;
  const monthly = monthlyRepayment(ask.amount, ratePct / 100, ask.termMonths);
  return monthly === null ? null : { monthly: Math.round(monthly), percent: Math.round(((repayments + monthly) / income) * 100) };
}

/** What the client repays each month, all loans and cards together. */
export const repaidNow = (loans: Debt[]): number => Math.round(loans.reduce((t, l) => t + Number(l.monthly_repayment ?? 0), 0));

/** The yearly rate the sums use for a product, always shown as an example. */
export const exampleRate = (p: Pick<CatalogProduct, "exampleRatePct">): number => p.exampleRatePct ?? 9;

export interface PayCheck { monthly: number; percent: number; /** The most of the pay loans may take, in percent. */ limit: number; fits: boolean }

/**
 * What part of the client's pay their loans would take with this one, against the most the product allows (Products in the
 * admin site). An example, never a bank's decision. Worked out here on the device, and kept nowhere.
 * Null: this product isn't held against the pay, or we don't know the pay.
 */
export function payCheck(p: CatalogProduct, amount: number, termMonths: number, income: Income | undefined): PayCheck | null {
  if (!p.maxPaySharePct || !income?.income) return null;
  const s = shareWith({ productType: p.productType, amount, termMonths }, income.income, repaidNow(income.loans), exampleRate(p));
  return s && { ...s, limit: p.maxPaySharePct, fits: s.percent <= p.maxPaySharePct };
}

export const LOANS: Record<string, string> = {
  personal: "Personal loan", mortgage: "Home loan", vehicle: "Vehicle loan", business: "Business loan", credit_card: "Credit card", other: "Other loan",
};
export const WORK: Record<string, string> = {
  employed: "Employed", self_employed: "Self-employed", retired: "Retired",
  business_owner: "Business owner", freelance: "Freelance", student: "Student", unemployed: "Not working",
};
