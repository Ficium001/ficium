import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ type: "payslip", read: {} as unknown, fail: "" as string, calls: [] as [string, any][] }));

vi.mock("../client-home.js", () => ({ clientHome: async () => ({ currency: "MUR" }) }));
vi.mock("../env.js", () => ({ Env: { aiAllowed: () => true, anthropicApiKey: () => "k" } }));
vi.mock("../api-traffic.js", () => ({
  traffic: { fetch: () => async () => ({ ok: true, json: async () => ({ content: [{ type: "text", text: JSON.stringify(state.read) }] }) }) },
}));
vi.mock("../db.js", () => {
  const answer = (name: string) => ({ error: state.fail === name ? { message: "permission denied", code: "42501" } : null });
  return {
    getServiceDb: () => ({
      from: (table: string) => ({
        select: () => ({ eq: () => ({ single: async () => ({ data: { id: "d", client_id: "c", doc_type: state.type, storage_path: "p", mime_type: "application/pdf" }, error: null }) }) }),
        update: (row: unknown) => ({ eq: async () => { state.calls.push([`update ${table}`, row]); return answer(table); } }),
        insert: async (row: unknown) => { state.calls.push([`insert ${table}`, row]); return answer(table); },
      }),
      rpc: async (fn: string, args: unknown) => { state.calls.push([fn, args]); return answer(fn); },
      storage: { from: () => ({ download: async () => ({ data: new Blob(["x"]), error: null }) }) },
    }),
  };
});
import { figures, handle } from "./vault-extract.js";

async function run() {
  const out = { status: 0, body: {} as any };
  const res = { status: (s: number) => { out.status = s; return res; }, json: (b: unknown) => { out.body = b; } };
  await handle({ document_id: "d" }, res);
  return out;
}
const slip = { employer_name: "Acme", employee_name: "A", gross_monthly: 50000, net_monthly: 45000, pay_date: "2026-12-31" };

describe("reading a vault document", () => {
  beforeEach(() => { Object.assign(state, { type: "payslip", read: slip, fail: "", calls: [] }); vi.spyOn(console, "error").mockImplementation(() => {}); });

  it("saves the figures and the status together, and logs the reading", async () => {
    expect(await run()).toMatchObject({ status: 200, body: { status: "attested" } });
    expect(state.calls).toContainEqual(["save_vault_figures", { p_document: "d", p_read: { income: 50000 } }]);
    expect(state.calls).toContainEqual(["insert client_vault_access_log", expect.objectContaining({ action: "extract" })]);
  });

  it("says it failed when the figures were not saved", async () => {
    state.fail = "save_vault_figures";
    expect(await run()).toMatchObject({ status: 500, body: { ok: false } });
    expect(state.calls.at(-1)).toEqual(["update client_vault_document", expect.objectContaining({ extract_status: "failed" })]);
  });

  it("saves nothing when what was read can't be kept", async () => {
    state.fail = "client_vault_document";
    expect((await run()).status).toBe(500);
    expect(state.calls.map(([c]) => c)).not.toContain("save_vault_figures");
  });

  it("reports a gap in the access log, and goes on", async () => {
    state.fail = "client_vault_access_log";
    expect((await run()).status).toBe(200);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("vault_access_not_logged"));
  });

  it("logs a document it could not make out, and saves no figure", async () => {
    state.read = { error: "unable_to_extract" };
    expect((await run()).body.status).toBe("failed");
    expect(state.calls.map(([c]) => c)).toEqual(["insert client_vault_access_log", "update client_vault_document"]);
  });
});

describe("the figures in it", () => {
  it.each([
    ["payslip", { gross_monthly: "45,000.00" }, { income: 45000 }],
    ["payslip", { gross_monthly: "about 45000" }, {}],
    ["payslip", { gross_monthly: -5 }, {}],
    ["tax_return", { gross_income: 600000 }, { income: 50000 }],
    ["bank_statement", { closing_balance: 9000 }, {}],
    ["loan_statement", { loan_type: "vehicle_loan", outstanding_balance: 300000, monthly_repayment: 9000, lender_name: " One ", remaining_months: 36 },
      { loan_type: "vehicle", outstanding: 300000, monthly: 9000, lender: "One", months: 36 }],
    ["loan_statement", { loan_type: "overdraft", outstanding_balance: 10 }, { loan_type: "other", outstanding: 10 }],
    ["credit_card_statement", { outstanding_balance: 20000, minimum_payment: 1000 }, { loan_type: "credit_card", outstanding: 20000, monthly: 1000 }],
    ["valuation_report", { property_address: "1 Royal Road", market_value: 3e6, valuation_date: "2026-02-31" }, { address: "1 Royal Road", market_value: 3e6 }],
    ["title_deed", { is_mortgaged: "no", deed_date: "2020-01-05" }, { deed_date: "2020-01-05" }],
    ["nic", { full_name: "A" }, {}],
  ] as const)("%s %j", (type, read, want) => expect(figures(type, read as Record<string, unknown>)).toEqual(want));
});
