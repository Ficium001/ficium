// src/individual/money/finance/hooks/useFinanceReporting.ts
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getNetWorthHistory, setReportingCurrency } from "@/individual/money/finance/api/history";
import { snapshotQuery } from "@/individual/money/networth/hooks/useSnapshot";
import type { Currency } from "@/individual/money/finance/types";
import { FinanceQueryKeys } from "@/individual/money/finance/hooks/useAccounts";
import { DashboardQueryKeys } from "@/individual/dashboard/hooks/useDashboard";

export function useNetWorthHistory(days = 180) {
  return useQuery({
    queryKey: [...FinanceQueryKeys.history, days],
    queryFn:  () => getNetWorthHistory(days),
    staleTime: 60_000,
  });
}

export const useReportingCurrency = () => useQuery({ ...snapshotQuery, select: (s) => s.currency });

export function useSetReportingCurrency() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (currency: Currency) => setReportingCurrency(currency),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: FinanceQueryKeys.accounts });
      qc.invalidateQueries({ queryKey: FinanceQueryKeys.holdings });
      qc.invalidateQueries({ queryKey: FinanceQueryKeys.history });
      qc.invalidateQueries({ queryKey: DashboardQueryKeys.profile });
      qc.invalidateQueries({ queryKey: snapshotQuery.queryKey });
    },
  });
}
