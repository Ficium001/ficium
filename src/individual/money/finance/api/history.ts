// src/individual/money/finance/api/history.ts
import { api } from "@/shared/lib/api";
import type { Currency, NetWorthHistoryPoint } from "@/individual/money/finance/types";

function mapRow(row: Record<string, unknown>): NetWorthHistoryPoint {
  return {
    snapshotDate:     row.snapshot_date as string,
    cashSavings:      Number(row.cash_savings ?? 0),
    fixedDeposits:    Number(row.fixed_deposits ?? 0),
    investmentsValue: Number(row.investments_value ?? 0),
    totalAssets:      Number(row.total_assets ?? 0),
    totalLiabilities: Number(row.total_liabilities ?? 0),
    netWorth:         Number(row.net_worth ?? 0),
    currency:         row.currency as Currency,
  };
}

export async function getNetWorthHistory(days = 180): Promise<NetWorthHistoryPoint[]> {
  const { data, error } = await api.get<Record<string, unknown>[] | null>(`/finance/history?days=${days}`);
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapRow);
}

export async function setReportingCurrency(currency: Currency): Promise<{ ok: boolean; error?: string }> {
  const { error } = await api.patch("/finance/currency", { currency });
  return { ok: !error, error: error?.message };
}

export async function getReportingCurrency(): Promise<Currency> {
  const { data } = await api.get<{ currency: Currency | null } | null>("/finance/snapshot");
  return data?.currency ?? "MUR";
}
