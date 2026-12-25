/** @module requests/income: what the client earns, asked before a loan request, and what banks read about it. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Answer } from "@/shared/lib/api";
import { monthlyRepayment } from "@/shared/lib/finance";

/** Products banks price on an income. The database holds the same list and has the last word (income_first). */
const INSTALMENTS = ["personal_loan", "mortgage", "leasing", "sme_loan", "business_loan"];
export const needsIncome = (productType: string) => INSTALMENTS.includes(productType) || productType === "credit_card" || productType === "overdraft";

export interface Income {
  work: string | null; income: number | null; years: number | null;
  /** Everything repaid each month, and the part of it from loans listed one by one in the profile. */
  repayments: number; listed: number;
  confirmed_at: string | null;
  /** Confirmed in the last 3 months: nothing to ask. */
  current: boolean;
}
export interface IncomeInput { work: string; income: number; years: number | null; repayments: number }
export interface Ask { productType: string; amount: number; termMonths: number }
/** The figures banks get, by the name they travel under (contract, request.published phase 1). */
export type Seen = Record<string, unknown>;

const need = <T,>({ data, error }: Answer<T>): T => { if (error) throw new Error(error.message); return data; };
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
      void qc.invalidateQueries({ queryKey: ["profile"] });
    },
  });
}

/** Whole percent of the income that goes to loans with this one, or null when it can't be said. */
export function shareWith(ask: Ask, income: number, repayments: number, ratePct: number): { percent: number; monthly: number } | null {
  if (!INSTALMENTS.includes(ask.productType) || !(income > 0)) return null;
  const monthly = monthlyRepayment(ask.amount, ratePct / 100, ask.termMonths);
  return monthly === null ? null : { monthly: Math.round(monthly), percent: Math.round(((repayments + monthly) / income) * 100) };
}

export const WORK: Record<string, string> = {
  employed: "Employed", self_employed: "Self-employed", retired: "Retired",
  business_owner: "Business owner", freelance: "Freelance", student: "Student", unemployed: "Not working",
};
