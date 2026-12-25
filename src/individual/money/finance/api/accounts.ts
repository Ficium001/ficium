// src/individual/money/finance/api/accounts.ts
import { api, type Answer } from "@/shared/lib/api";
import type { Account, AccountInput } from "@/individual/money/finance/types";

function mapRow(row: Record<string, unknown>): Account {
  return {
    id:               row.id as string,
    institutionName:  row.institution_name as string,
    accountType:      row.account_type as Account["accountType"],
    currency:         row.currency as Account["currency"],
    balance:          Number(row.balance ?? 0),
    balanceReporting: Number(row.balance_reporting ?? row.balance ?? 0),
    notes:            (row.notes as string | null) ?? null,
    createdAt:        row.created_at as string,
    updatedAt:        row.updated_at as string,
  };
}

export async function listAccounts(): Promise<Account[]> {
  const { data, error } = await api.get<Record<string, unknown>[] | null>("/finance/accounts");
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapRow);
}

const outcome = ({ error }: Answer<unknown>) => ({ ok: !error, error: error?.message });

export const createAccount = async (input: AccountInput) => outcome(await api.post("/finance/accounts", input));
export const updateAccount = async (id: string, input: AccountInput) => outcome(await api.patch(`/finance/accounts/${id}`, input));
export const deleteAccount = async (id: string) => outcome(await api.delete(`/finance/accounts/${id}`));
