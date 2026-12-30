/** The borrower's money: accounts, holdings, what they are worth over time, and the yearly picture. */
import { z } from "zod";
import { got, operation } from "./kernel.js";

const currency = z.string().regex(/^[A-Z]{3}$/, "must be a currency code");
const amount = z.number().min(-1e13).max(1e13);
const notes = z.string().max(2000).nullish();

const accountInput = z.object({
  institutionName: z.string().trim().min(1).max(200), accountType: z.string().max(40), currency, balance: amount, notes,
});
const accountArgs = (id: string | null, a: z.output<typeof accountInput>) => ({
  p_id: id, p_institution_name: a.institutionName, p_account_type: a.accountType, p_currency: a.currency,
  p_balance: a.balance, p_notes: a.notes ?? null,
});

const holdingInput = z.object({
  assetType: z.string().max(40), symbol: z.string().trim().min(1).max(40), exchange: z.string().max(40).nullish(),
  quantity: amount, currency, costBasis: amount.nullish(), notes,
});
const holdingArgs = (id: string | null, h: z.output<typeof holdingInput>) => ({
  p_id: id, p_asset_type: h.assetType, p_symbol: h.symbol, p_exchange: h.exchange ?? "", p_quantity: h.quantity,
  p_currency: h.currency, p_cost_basis: h.costBasis ?? null, p_notes: h.notes ?? null,
});

const SNAPSHOT = [
  "currency", "cash_savings", "fixed_deposits", "investments_value", "property_value", "vehicle_value", "business_assets",
  "other_assets", "total_assets", "mortgage_balance", "personal_loan_balance", "credit_card_balance", "vehicle_loan_balance",
  "other_liabilities", "total_liabilities", "net_worth", "debt_to_income_ratio", "monthly_income", "monthly_expenses",
  "monthly_loan_payments", "monthly_savings", "snapshot_date", "updated_at",
].join(", ");

export const finance = [
  operation({
    method: "GET", path: "/finance/accounts",
    run: async ({ db }) => got(await db.rpc("finance_accounts_summary", { p_reporting_currency: null })),
  }),
  operation({
    method: "POST", path: "/finance/accounts", input: accountInput,
    run: async ({ db, input }) => ({ id: got(await db.rpc("finance_upsert_account", accountArgs(null, input))) }),
  }),
  operation({
    method: "PATCH", path: "/finance/accounts/:id", input: accountInput,
    run: async ({ db, params, input }) => ({ id: got(await db.rpc("finance_upsert_account", accountArgs(params.id, input))) }),
  }),
  operation({
    method: "DELETE", path: "/finance/accounts/:id",
    run: async ({ db, params }) => { got(await db.rpc("finance_delete_account", { p_id: params.id })); },
  }),

  operation({
    method: "GET", path: "/finance/holdings",
    run: async ({ db }) => got(await db.rpc("finance_holdings_summary", { p_reporting_currency: null })),
  }),
  operation({
    method: "POST", path: "/finance/holdings", input: holdingInput,
    run: async ({ db, input }) => ({ id: got(await db.rpc("finance_upsert_holding", holdingArgs(null, input))) }),
  }),
  operation({
    method: "PATCH", path: "/finance/holdings/:id", input: holdingInput,
    run: async ({ db, params, input }) => ({ id: got(await db.rpc("finance_upsert_holding", holdingArgs(params.id, input))) }),
  }),
  operation({
    method: "DELETE", path: "/finance/holdings/:id",
    run: async ({ db, params }) => { got(await db.rpc("finance_delete_holding", { p_id: params.id })); },
  }),

  operation({
    method: "GET", path: "/finance/history",
    input: z.object({ days: z.coerce.number().int().min(1).max(3650).default(180) }),
    run: async ({ db, input }) => got(await db.rpc("finance_get_net_worth_history", { p_days: input.days })),
  }),
  operation({
    method: "PATCH", path: "/finance/currency", input: z.object({ currency }),
    run: async ({ db, input }) => { got(await db.rpc("set_reporting_currency", { p_currency: input.currency })); },
  }),

  operation({
    method: "GET", path: "/finance/snapshot",
    run: async ({ db, me }) => got(await db.from("client_financial_snapshot").select(SNAPSHOT).eq("client_id", me).maybeSingle()),
  }),
  // Only what the borrower declares. Totals, income and debts are the database's own sums.
  operation({
    method: "PATCH", path: "/finance/snapshot",
    input: z.object({
      cashSavings: amount, fixedDeposits: amount, investmentsValue: amount, propertyValue: amount, vehicleValue: amount,
      businessAssets: amount, otherAssets: amount, monthlyExpenses: amount, monthlySavings: amount,
    }),
    run: async ({ db, me, input }) => {
      got(await db.from("client_financial_snapshot").upsert({
        client_id: me,
        cash_savings: input.cashSavings, fixed_deposits: input.fixedDeposits, investments_value: input.investmentsValue,
        property_value: input.propertyValue, vehicle_value: input.vehicleValue, business_assets: input.businessAssets,
        other_assets: input.otherAssets, monthly_expenses: input.monthlyExpenses, monthly_savings: input.monthlySavings,
        snapshot_date: new Date().toISOString().slice(0, 10),
      }, { onConflict: "client_id" }));
    },
  }),
];
