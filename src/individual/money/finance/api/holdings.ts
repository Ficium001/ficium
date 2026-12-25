// src/individual/money/finance/api/holdings.ts
import { api, type Answer } from "@/shared/lib/api";
import type { Holding, HoldingInput } from "@/individual/money/finance/types";

function mapRow(row: Record<string, unknown>): Holding {
  return {
    id:                     row.id as string,
    assetType:              row.asset_type as Holding["assetType"],
    symbol:                 row.symbol as string,
    exchange:               (row.exchange as string | null) ?? null,
    quantity:               Number(row.quantity ?? 0),
    currency:               row.currency as string,
    costBasis:              row.cost_basis != null ? Number(row.cost_basis) : null,
    price:                  row.price != null ? Number(row.price) : null,
    priceCurrency:          (row.price_currency as string | null) ?? null,
    priceFetchedAt:         (row.price_fetched_at as string | null) ?? null,
    marketValueNative:      Number(row.market_value_native ?? 0),
    marketValueReporting:   Number(row.market_value_reporting ?? 0),
    costBasisReporting:     row.cost_basis_reporting != null ? Number(row.cost_basis_reporting) : null,
    unrealizedPlReporting:  row.unrealized_pl_reporting != null ? Number(row.unrealized_pl_reporting) : null,
    unrealizedPlPct:        row.unrealized_pl_pct != null ? Number(row.unrealized_pl_pct) : null,
    notes:                  (row.notes as string | null) ?? null,
  };
}

export async function listHoldings(): Promise<Holding[]> {
  const { data, error } = await api.get<Record<string, unknown>[] | null>("/finance/holdings");
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapRow);
}

const outcome = ({ error }: Answer<unknown>) => ({ ok: !error, error: error?.message });

export const createHolding = async (input: HoldingInput) => outcome(await api.post("/finance/holdings", input));
export const updateHolding = async (id: string, input: HoldingInput) => outcome(await api.patch(`/finance/holdings/${id}`, input));
export const deleteHolding = async (id: string) => outcome(await api.delete(`/finance/holdings/${id}`));
