// @vitest-environment node
/**
 * /api/v1 for real: the built server, PostgREST, and Postgres with the App DB made from supabase/.
 * One borrower does everything the app can do. Then another one tries it on the first one's things.
 *
 * It needs a database, so `npm test` skips it. CI runs it in its own job, with:
 *   V1_DB          psql connection (superuser) to a database built by scripts/app_schema_baseline.py
 *   V1_REST        PostgREST in front of that database
 *   V1_JWT_SECRET  what PostgREST checks tokens with
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPERATIONS } from "../api/v1.js";

const { V1_DB = "", V1_REST = "", V1_JWT_SECRET = "" } = process.env;

const sql = (query: string): string => execFileSync("psql", [V1_DB, "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();

function token(sub: string, { secret = V1_JWT_SECRET, expiresIn = 3600, role = "authenticated" } = {}): string {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub, role, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + expiresIn })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

/** Supabase's front door: /rest/v1 goes to PostgREST; /storage/v1 signs links, for the token's own folder only. */
function supabase(): Promise<Server> {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = req.url ?? "";
    if (url.startsWith("/rest/v1/")) {
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !["host", "connection", "content-length", "apikey"].includes(k))) as Record<string, string>;
      if (!headers.authorization?.startsWith("Bearer ey")) delete headers.authorization; // the publishable key: nobody
      const r = await fetch(V1_REST + url.slice("/rest/v1".length), { method: req.method, headers, ...(chunks.length && { body: Buffer.concat(chunks) }) });
      res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !["content-encoding", "transfer-encoding", "content-length", "connection"].includes(k))));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (url === "/auth/v1/user") {
      const { sub } = JSON.parse(Buffer.from((req.headers.authorization ?? "..").split(".")[1] ?? "", "base64url").toString() || "{}") as { sub?: string };
      res.writeHead(sub ? 200 : 401, { "content-type": "application/json" });
      return res.end(JSON.stringify(sub ? { id: sub, email: `${sub}@example.test`, role: "authenticated" } : {}));
    }
    const link = /^\/storage\/v1\/object\/(upload\/sign|sign)\/([^/]+)\/([^/]+)\/(.+)$/.exec(url);
    const claims = JSON.parse(Buffer.from((req.headers.authorization ?? "..").split(".")[1], "base64url").toString() || "{}") as { sub?: string };
    res.setHeader("content-type", "application/json");
    if (!link || link[3] !== claims.sub) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" }));
    }
    const signed = `/object/${link[1]}/${link[2]}/${link[3]}/${link[4]}?token=t`;
    return res.end(JSON.stringify(link[1] === "sign" ? { signedURL: signed } : { url: signed }));
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(server)));
}

describe.skipIf(!V1_DB)("/api/v1 on a real database", () => {
  const ana = randomUUID();
  const ben = randomUUID();
  const bank = randomUUID();
  let front: Server;
  let api: ChildProcess;
  let base = "";
  const tried = new Set<string>();

  type Answer = { status: number; ok: boolean; data: any; error?: string; code?: string };
  async function call(who: string | null, method: string, path: string, body?: unknown): Promise<Answer> {
    const route = path.split("?")[0].replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, ":id");
    const r = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { ...(who && { Authorization: `Bearer ${who.startsWith("ey") ? who : token(who)}` }), ...(body !== undefined && { "Content-Type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const json = (await r.json()) as Omit<Answer, "status">;
    if (r.ok) tried.add(`${method} ${route}`);
    return { status: r.status, ...json };
  }
  /** Does it as Ana, and expects it to work. */
  const does = async (method: string, path: string, body?: unknown): Promise<any> => {
    const a = await call(ana, method, path, body);
    expect(a, `${method} ${path}`).toMatchObject({ status: 200, ok: true });
    return a.data;
  };

  beforeAll(async () => {
    for (const [id, name] of [[ana, "Ana Client"], [ben, "Ben Other"]]) {
      sql(`INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data) VALUES ('${id}', 'authenticated', 'authenticated', '${id}@example.test',
           '{"full_name": "${name}", "first_name": "${name.split(" ")[0]}", "last_name": "${name.split(" ")[1]}", "country": "Mauritius"}')`);
    }
    front = await supabase();
    const port = 20000 + Math.floor(Math.random() * 20000);
    base = `http://127.0.0.1:${port}`;
    api = spawn(process.execPath, ["dist-server/index.js"], {
      env: { PATH: process.env.PATH, PORT: String(port), HOST: "127.0.0.1", SUPABASE_URL: `http://127.0.0.1:${(front.address() as AddressInfo).port}`, SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test", SUPABASE_SERVICE_ROLE_KEY: token(randomUUID(), { role: "service_role" }) },
      stdio: ["ignore", "ignore", "pipe"],
    });
    for (let i = 0; i < 50 && !(await fetch(`${base}/healthz`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
  }, 30_000);

  afterAll(() => {
    api?.kill();
    front?.close();
  });

  it("tells everybody what is the same for everybody, signed in or not", async () => {
    expect((await call(null, "GET", "/settings")).data).toHaveProperty(["kyc.upload_max_mb"]);
    expect((await call(null, "GET", "/catalogue")).data).toMatchObject({ country: "MU", home: "MUR", products: expect.arrayContaining([expect.objectContaining({ code: "personal_loan" })]) });
    expect((await call(null, "GET", "/catalogue?country=KE")).data).toBeNull();
    expect((await call(null, "GET", "/countries")).data).toEqual([expect.objectContaining({ country: "MU", name: "Mauritius", mobileLengths: [8] })]);
    expect((await call(null, "GET", "/release-policy")).data).toEqual(expect.arrayContaining([expect.objectContaining({ platform: "android" })]));
    expect((await call(null, "GET", "/markets")).data).toMatchObject({ tickers: expect.any(Array), fx: expect.any(Array) });
    expect((await call(null, "GET", "/markets/news")).data).toMatchObject({ news: expect.any(Array), stories: expect.any(Array) });
    // Even with a session that ended: it is not about them.
    expect((await call(token(ana, { expiresIn: -60 }), "GET", "/settings")).status).toBe(200);
  });

  it("turns away whoever is not signed in", async () => {
    for (const o of OPERATIONS.filter((x) => !x.open)) {
      const path = o.path.replace(/:[a-z]+/g, () => randomUUID());
      expect(await call(null, o.method, path, o.method === "GET" || o.method === "DELETE" ? undefined : {}), `${o.method} ${o.path}`).toMatchObject({ status: 401, ok: false });
    }
    expect(await call(token(ana, { expiresIn: -60 }), "GET", "/profile")).toMatchObject({ status: 401, code: "SESSION_ENDED" });
    expect(await call(token(ana, { secret: "somebody-else's-secret-of-32-characters" }), "GET", "/profile")).toMatchObject({ status: 401, code: "SESSION_ENDED" });
    expect(await call("ey.not.a-token", "GET", "/profile")).toMatchObject({ status: 401 });
  });

  it("refuses what it doesn't know, without a word about the database", async () => {
    expect(await call(ana, "GET", "/clients")).toMatchObject({ status: 404 });
    expect(await call(ana, "GET", "/requests/1%20or%201=1")).toMatchObject({ status: 404 });
    expect(await call(ana, "DELETE", "/profile")).toMatchObject({ status: 405 });
    expect(await call(ana, "PATCH", "/profile", { kyc_status: "verified" })).toMatchObject({ status: 422 });
    expect(await call(ana, "PATCH", "/profile", {})).toMatchObject({ status: 422 });
    const wrong = await call(ana, "POST", "/vault/documents", { docType: "no_such_type", fileName: "a.pdf", type: "application/pdf", size: 10 });
    expect(wrong).toMatchObject({ status: 422, code: "NOT_VALID" });
    expect(wrong.error).not.toMatch(/enum|syntax|vault_doc_type/);
  });

  it("role and profile", async () => {
    expect(await does("GET", "/role")).toMatchObject({ role: "client", home: { country: "MU", currency: "MUR", dialCode: "230", idName: "NIC" } });
    expect(await does("GET", "/profile")).toMatchObject({ user_id: ana, full_name: "Ana Client", kyc_status: "pending", completion_percent: 20 });
    await does("PATCH", "/profile", { name: { first: "Anna", last: "Client" }, country: "Mauritius" });
    await does("PATCH", "/profile", { addressLine1: "1 Royal Road", city: "Curepipe", country: "Mauritius" });
    expect(await does("GET", "/profile")).toMatchObject({ full_name: "Anna Client", first_name: "Anna", address_line_1: "1 Royal Road", city: "Curepipe" });
  });

  it("the financial profile: saved, scored by the database, and written down", async () => {
    expect(await does("GET", "/dossier")).toMatchObject({ dossier: null, employment: null, loans: [], compliance: null });
    const input = {
      employmentStatus: "employed", monthlyIncome: 60000, additionalIncome: 0, dependants: 2,
      employmentDetails: { employerName: "Sugar Ltd", employmentType: "permanent", yearsOfEmployment: 4 },
      assets: { savings: 100000, investments: 0, propertyValue: 0, vehicleValue: 0, businessAssets: 0, otherAssets: 0 },
      hasExistingLoans: true, loans: [{ loanType: "vehicle", outstandingAmount: 200000, monthlyRepayment: 8000, bankName: "A Bank" }],
      compliance: { sourceOfWealth: "salary", isPep: false, taxResidency: "MU", missedRepayments: false, blacklisted: false, bankruptcy: false, legalDisputes: false },
    };
    const scores = await does("PATCH", "/dossier", input);
    expect(scores.health_score).toEqual(expect.any(Number));
    expect(await does("GET", "/dossier")).toMatchObject({
      dossier: { employment_status: "employed", dependants: 2 }, employment: { employer_name: "Sugar Ltd" },
      loans: [{ loan_type: "vehicle", bank_name: "A Bank" }], compliance: { tax_residency: "MU" }, assets: { cash_savings: 100000 },
    });
    // A loan the database refuses (too big for its column) leaves the loans that were there.
    expect(await call(ana, "PATCH", "/dossier", { ...input, loans: [{ ...input.loans[0], outstandingAmount: 1e13 }] })).toMatchObject({ status: 422, code: "NOT_VALID" });
    expect(await call(ana, "PATCH", "/dossier", { ...input, loans: [{ ...input.loans[0], loanType: "no_such_type" }] })).toMatchObject({ status: 422 });
    expect((await does("GET", "/dossier")).loans).toMatchObject([{ loan_type: "vehicle" }]);
    // The main income in another currency, saved twice: rupees are worked out, not typed.
    sql(`INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, fetched_at) VALUES ('GBP', 'GBP/MUR', 'A Bank', 46, 48, now())`);
    for (let i = 0; i < 2; i++) {
      await does("PATCH", "/dossier", { ...input, monthlyIncome: 2000, incomeCurrency: "GBP" });
      expect((await does("GET", "/dossier")).dossier).toMatchObject({ monthly_income: 94000, income_currency: "GBP", income_amount: 2000 });
    }
    // Scores that are sent are ignored; the database's own formula is the only one.
    expect(await does("PATCH", "/dossier", { ...input, health_score: 100, risk_score: 0, healthScore: 100 })).toEqual(scores);
    await does("PATCH", "/dossier", { ...input, hasExistingLoans: false, loans: [] });
    expect((await does("GET", "/dossier")).loans).toEqual([]);
    expect((await does("POST", "/dossier/preview", { income: 60000, netWorth: 100000, totalAssets: 100000, monthlyRepayment: 0 })).health_score).toEqual(expect.any(Number));
    const log = await does("GET", "/activity?limit=10");
    expect(log.map((e: any) => e.event_label)).toEqual([...Array(4).fill("financial profile updated"), "financial profile created"]);
  });

  it("money: accounts, holdings, currency, history and the yearly picture", async () => {
    const { id } = await does("POST", "/finance/accounts", { institutionName: "A Bank", accountType: "savings", currency: "MUR", balance: 5000 });
    await does("PATCH", `/finance/accounts/${id}`, { institutionName: "A Bank", accountType: "savings", currency: "MUR", balance: 7000, notes: "rainy days" });
    expect(await does("GET", "/finance/accounts")).toMatchObject([{ id, balance: 7000, notes: "rainy days" }]);
    const holding = await does("POST", "/finance/holdings", { assetType: "stock", symbol: "MCBG", exchange: "SEM", quantity: 10, currency: "MUR", costBasis: 300 });
    await does("PATCH", `/finance/holdings/${holding.id}`, { assetType: "stock", symbol: "MCBG", exchange: "SEM", quantity: 12, currency: "MUR", costBasis: 300 });
    expect(await does("GET", "/finance/holdings")).toMatchObject([{ id: holding.id, quantity: 12 }]);
    // Looking at accounts in dollars changes how they are shown. The totals stay in rupees, like the debts and the scores.
    sql("INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, rate_basis) VALUES ('USD', 'USD/MUR', 'A Bank', 40, 60, 'live')");
    await does("PATCH", "/finance/currency", { currency: "USD" });
    expect(await does("GET", "/finance/accounts")).toMatchObject([{ id, balance: 7000, balance_reporting: 140 }]);
    expect(await does("GET", "/finance/snapshot")).toMatchObject({ currency: "USD", cash_savings: 7000, net_worth: 7000 });
    expect(await does("GET", "/finance/history?days=30")).toMatchObject([{ currency: "MUR", cash_savings: 7000, net_worth: 7000 }]);
    await does("PATCH", "/finance/currency", { currency: "MUR" });
    await does("PATCH", "/finance/snapshot", {
      cashSavings: 1, fixedDeposits: 2, investmentsValue: 3, propertyValue: 4000, vehicleValue: 5, businessAssets: 6, otherAssets: 7, monthlyExpenses: 8, monthlySavings: 9,
    });
    expect(await does("GET", "/finance/snapshot")).toMatchObject({ property_value: 4000, monthly_expenses: 8, currency: "MUR" });
    await does("DELETE", `/finance/holdings/${holding.id}`);
    await does("DELETE", `/finance/accounts/${id}`);
    expect(await does("GET", "/finance/accounts")).toEqual([]);
  });

  it("the identity check: the form, a place for each photo, and nobody else's photos", async () => {
    expect(await does("GET", "/identity")).toMatchObject({ requirements: expect.objectContaining({ proof_of_address: expect.any(Boolean) }), dateOfBirth: null });
    const file = await does("POST", "/identity/files", { kind: "id", type: "image/jpeg" });
    expect(file.path).toMatch(new RegExp(`^${ana}/id-\\d+\\.jpg$`));
    expect(file.uploadUrl).toContain(`/storage/v1/object/upload/sign/kyc-documents/${file.path}?token=`);
    expect(await call(ana, "POST", "/identity/files", { kind: "id", type: "text/html" })).toMatchObject({ status: 422, code: "FILE_TYPE" });
    expect((await does("POST", "/identity/files/links", { paths: [file.path] })).links).toHaveLength(1);
    expect(await call(ana, "POST", "/identity/files/links", { paths: [`${ben}/id-1.jpg`] })).toMatchObject({ status: 403 });
    expect(await call(ana, "POST", "/identity/files/links", { paths: [`${ana}/../${ben}/id-1.jpg`] })).toMatchObject({ status: 403 });
    expect(await does("POST", "/identity/reopen")).toMatchObject({ ok: false, error: "not_verified" });
  });

  let request = "";
  it("requests: only once verified, with a brief that says nothing about who asks", async () => {
    await does("PATCH", "/request-draft", { payload: { v: 1, stage: "amount", answers: {} } });
    expect(await does("GET", "/request-draft")).toMatchObject({ payload: { stage: "amount" } });
    await does("DELETE", "/request-draft");
    expect(await does("GET", "/request-draft")).toBeNull();

    const ask = { productType: "personal_loan", amount: 250000, purpose: "a roof", preferredTermMonths: 48, maxRate: 9.5, productAnswers: { purpose: "home" } };
    expect(await call(ana, "POST", "/requests", ask)).toMatchObject({ status: 403, code: "KYC_REQUIRED", error: "Verify your identity before you post a request." });
    sql(`UPDATE public.clients SET kyc_status = 'verified' WHERE id IN ('${ana}', '${ben}')`);
    // A loan needs an income; ana gave hers with her profile, ben did not.
    expect(await call(ben, "POST", "/requests", ask)).toMatchObject({ status: 403, code: "INCOME_REQUIRED", error: "Tell us what you earn before you post this request." });
    expect(await does("GET", "/income")).toMatchObject({ work: "employed", current: true });
    expect(await call(ana, "POST", "/income", { work: "employed", income: 0, years: 3 })).toMatchObject({ status: 422, error: "Enter what you earn each month." });
    expect(await does("POST", "/income", { work: "employed", income: 45000, years: 3, loans: [{ loanType: "personal", outstandingAmount: 90000, monthlyRepayment: 5000, bankName: "Blue Bay Bank" }] }))
      .toMatchObject({ income: 45000, current: true, loans: [{ bank_name: "Blue Bay Bank", monthly_repayment: 5000 }] });
    expect(await does("POST", "/income/preview", { productType: "personal_loan", amount: 300000, termMonths: 36 }))
      .toMatchObject({ income_basis: "told", income_verified: false, gross_monthly_income: 45000, dsr_post_pct: 32.3, dsr_example_rate: 0.09 });
    // Paid in euros: the rupees are worked out by the database. Then back to rupees.
    sql(`INSERT INTO public.market_fx_rates (currency_code, currency_pair, bank_name, buy_rate, sell_rate, fetched_at) VALUES ('EUR', 'EUR/MUR', 'A Bank', 49, 51, now())`);
    expect(await does("POST", "/income", { work: "employed", income: 4000, currency: "EUR", years: 3 })).toMatchObject({ income: 200000, income_currency: "EUR", income_amount: 4000 });
    expect(await does("GET", "/profile")).toMatchObject({ monthly_income: 200000, income_currency: "EUR", income_amount: 4000 });
    expect(await does("POST", "/income/preview", { productType: "personal_loan", amount: 300000, termMonths: 36 }))
      .toMatchObject({ gross_monthly_income: 200000, income_currency: "EUR", income_amount: 4000 });
    expect(await call(ana, "POST", "/income", { work: "employed", income: 4000, currency: "XXX", years: 3 })).toMatchObject({ status: 422, error: "Choose the currency you are paid in." });
    await does("POST", "/income", { work: "employed", income: 45000, years: 3 });
    ({ id: request } = await does("POST", "/requests", ask));

    const seen = await does("GET", `/requests/${request}`);
    expect(seen).toMatchObject({ id: request, amount: 250000, status: "open", allocations: null, named_bidder_consent: false });
    expect(seen.anonymized_brief).toMatch(/^Mauritius client seeking Personal Loan of (Rs|MUR)\s250,000\. Preferred term: 48 months\. Max rate: 9\.5% a year\. Purpose: a roof\.$/);
    expect(await does("GET", "/requests")).toMatchObject([{ id: request, product_type: "personal_loan" }]);

    const both = await does("POST", "/requests/portfolio", {
      amount: 300000, purpose: "growth", preferredTermMonths: 60, allocationMode: "client_specified", namedBidderConsent: true, namedBidderFields: ["full_name"],
      allocations: [{ productType: "fixed_deposit", amount: 100000 }, { productType: "unit_trust", amount: 200000 }],
    });
    expect(await does("GET", `/requests/${both.id}`)).toMatchObject({ product_type: "mixed_portfolio", named_bidder_consent: true, allocations: [{ product_type: "fixed_deposit", amount: 100000 }, { product_type: "unit_trust", amount: 200000 }] });
    expect(await call(ana, "POST", "/requests/portfolio", { amount: 1, purpose: "", preferredTermMonths: 1, allocationMode: "client_specified", allocations: [] })).toMatchObject({ status: 422 });

    expect(await does("PATCH", `/requests/${request}/sharing`, { consent: true, fields: ["full_name"] })).toMatchObject({ ok: true });
    expect(await does("POST", `/requests/${both.id}/cancel`)).toMatchObject({ ok: true });
    expect(await does("GET", `/requests/${both.id}`)).toMatchObject({ status: "closed" });
    // Our own limits, in our own words.
    expect(await call(ana, "POST", "/requests", { ...ask, amount: 1 })).toMatchObject({ status: 422, code: "REFUSED", error: expect.stringMatching(/amount must be between/) });
  });

  it("which banks see a request", async () => {
    const ask = { productType: "personal_loan", amount: 250000, purpose: "a roof", preferredTermMonths: 48 };
    const five = Array.from({ length: 5 }, () => randomUUID());
    sql(`INSERT INTO integration.institution_directory (institution_id, bank, name, country, product_types)
         SELECT id::uuid, 'shared', 'Bank ' || n, 'MU', '{personal_loan,mixed_portfolio}' FROM unnest('{${five.join()}}'::text[]) WITH ORDINALITY x(id, n);
         UPDATE admin.platform_config SET value = 'true' WHERE key = 'banks.choice_on'`);
    expect((await does("GET", "/bank-choices?product=personal_loan")).banks).toHaveLength(5);
    expect((await does("GET", "/bank-choices?product=mortgage")).banks).toHaveLength(0);
    expect((await does("PATCH", "/bank-choices", { leftOut: [five[0]] })).banks[0]).toEqual({ id: five[0], name: "Bank 1", left_out: true });
    expect((await call(ben, "GET", "/bank-choices")).data.banks.every((b: { left_out: boolean }) => !b.left_out)).toBe(true);
    const post = (more: object) => call(ana, "POST", "/requests", { ...ask, ...more });
    const listed = (await post({})).data.id;
    expect((await does("GET", `/requests/${listed}`)).banks).toEqual({ can_let_in: true, left_out: [{ id: five[0], name: "Bank 1" }] });
    expect(await post({ excludedBanks: five })).toMatchObject({ status: 422, error: "At least one bank must be able to see your request. Let one back in." });
    expect(await post({ excludedBanks: ["Bank 1"] })).toMatchObject({ status: 422 });
    const id = (await post({ excludedBanks: [five[1], five[2]] })).data.id;
    expect(await call(ben, "POST", `/requests/${id}/banks/${five[1]}`)).toMatchObject({ status: 422, error: "We couldn't find this request." });
    expect(await does("POST", `/requests/${id}/banks/${five[1]}`)).toEqual({ can_let_in: true, left_out: [{ id: five[2], name: "Bank 3" }] });
    await does("PATCH", "/bank-choices", { leftOut: [] });
    sql(`UPDATE admin.platform_config SET value = 'false' WHERE key = 'banks.choice_on'; DELETE FROM public.requests WHERE id IN ('${listed}', '${id}')`);
  });

  it("messages and alerts", async () => {
    sql(`INSERT INTO public.notifications (user_id, kind, title, metadata) VALUES
         ('${ana}', 'chat_message', 'A message', '{"request_id": "${request}", "institution_id": "${bank}"}'), ('${ana}', 'system', 'Hello', '{}'), ('${ben}', 'system', 'For Ben', '{}')`);
    // After accepting (supabase/tests/after_accept.test.sql has every rule).
    expect(await does("GET", "/alert-choices")).toMatchObject({ new_offer: true, message: true });
    expect(await does("PATCH", "/alert-choices", { alert: "message", email: false })).toMatchObject({ new_offer: true, message: false });
    expect(await call(ana, "PATCH", "/alert-choices", { alert: "bank_answer", email: false })).toMatchObject({ status: 422 });
    expect((await does("GET", `/requests/${request}`)).acceptance).toBeNull();
    const nothing = { status: 422, error: "There is no accepted offer to change on this request." };
    expect(await call(ana, "POST", `/requests/${request}/after-accept`, { outcome: "withdrawn" })).toMatchObject(nothing);
    const bid = randomUUID();
    sql(`UPDATE public.requests SET status = 'accepted', accepted_bid_id = '${bid}' WHERE id = '${request}';
         INSERT INTO public.bid_acceptances (bid_id, request_id, client_id, institution_id, answer_due_at) VALUES ('${bid}', '${request}', '${ana}', '${bank}', now() + interval '5 days')`);
    expect((await does("GET", `/requests/${request}`)).acceptance).toMatchObject({ bid_id: bid, institution_id: bank, answer: null });
    expect(await call(ben, "POST", `/requests/${request}/after-accept`, { outcome: "withdrawn" })).toMatchObject(nothing);
    await does("POST", `/requests/${request}/after-accept`, { outcome: "withdrawn" });
    expect(await does("GET", `/requests/${request}`)).toMatchObject({ status: "open", acceptance: null });

    expect(await does("GET", `/requests/${request}/messages/${bank}`)).toEqual([]);
    const { count } = await does("GET", "/notifications/unread");
    await does("POST", `/requests/${request}/messages/${bank}/read`);
    expect((await does("GET", "/notifications/unread")).count).toBe(count - 1);
    const all = await does("GET", "/notifications?limit=200");
    await does("POST", `/notifications/${all.find((n: any) => n.kind === "system").id}/read`);
    expect((await does("GET", "/notifications/unread")).count).toBe(count - 2);
    await does("POST", "/notifications/read");
    expect((await does("GET", "/notifications/unread")).count).toBe(0);
    await does("DELETE", "/notifications");
    expect(await does("GET", "/notifications")).toEqual([]);
    expect(sql(`SELECT count(*) FROM public.notifications WHERE user_id = '${ben}' AND read_at IS NULL AND title = 'For Ben'`)).toBe("1");
  });

  let document = "";
  it("the vault: every upload and every view is in the access log", async () => {
    const added = await does("POST", "/vault/documents", { docType: "payslip", fileName: "march.pdf", type: "application/pdf", size: 1234 });
    document = added.document.id;
    expect(added.uploadUrl).toMatch(new RegExp(`/upload/sign/documents/${ana}/payslip/\\d+\\.pdf`));
    await does("POST", `/vault/documents/${document}/uploaded`);
    expect(await does("GET", "/vault/documents")).toMatchObject([{ id: document, doc_type: "payslip", file_name: "march.pdf" }]);
    expect(await does("GET", `/vault/documents/${document}`)).toMatchObject({ id: document, extract_status: expect.any(String) });
    expect((await does("GET", `/vault/documents/${document}/link`)).url).toContain(`/object/sign/documents/${ana}/payslip/`);
    expect(sql(`SELECT string_agg(action, ',' ORDER BY created_at) FROM public.client_vault_access_log WHERE document_id = '${document}'`)).toBe("upload,view");
    expect(await does("GET", "/vault/properties")).toEqual([]);

    const failed = await does("POST", "/vault/documents", { docType: "payslip", fileName: "april.pdf", type: "application/pdf", size: 1 });
    await does("DELETE", `/vault/documents/${failed.document.id}?neverUploaded=true`);
    expect(sql(`SELECT count(*) FROM public.client_vault_document WHERE id = '${failed.document.id}'`)).toBe("0");
  });

  it("the vault: what is read from a document reaches the profile, and only the server saves it", async () => {
    const report = (await does("POST", "/vault/documents", { docType: "valuation_report", fileName: "house.pdf", type: "application/pdf", size: 1234 })).document.id;
    const save = async (who: string) => (await fetch(`${V1_REST}/rpc/save_vault_figures`, {
      method: "POST", headers: { Authorization: `Bearer ${who}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_document: report, p_read: { address: "1 Royal Road", market_value: 3_000_000 } }),
    })).text();
    expect(await save(token(ana))).toContain("PT403");
    expect(await save(token(randomUUID(), { role: "service_role" }))).toBe("");
    expect((await does("GET", `/vault/documents/${report}`)).extract_status).toBe("attested");
    expect((await does("GET", "/dossier")).assets.property_value).toBe(3_000_000);
    await does("DELETE", `/vault/documents/${report}`);
  });

  it("chats with the adviser: each on its own, in order", async () => {
    const [loan, savings] = [randomUUID(), randomUUID()];
    const tomorrow = Date.now() + 24 * 3600 * 1000; // a phone whose clock is wrong
    const said = async (id: string) => (await does("GET", `/advisor/chats/${id}`)).map((m: any) => [m.role, m.content]);
    await does("POST", "/advisor/messages", { chatId: loan, question: " Can I  afford it? ", answer: "Let's look.", askedAt: Date.now() - 1000 });
    await does("POST", "/advisor/messages", { chatId: savings, question: "Where do I start?", answer: "Here.", askedAt: Date.now() });
    await does("POST", "/advisor/messages", { chatId: loan, question: "And a car?", answer: "Yes.", askedAt: tomorrow });
    expect(await said(loan)).toEqual([["user", "Can I  afford it?"], ["assistant", "Let's look."], ["user", "And a car?"], ["assistant", "Yes."]]);
    expect(await does("GET", "/advisor/chats")).toEqual([{ id: loan, title: "Can I afford it?", last_at: expect.any(String) }, expect.objectContaining({ id: savings })]);
    const [newest] = await does("GET", "/advisor/chats?limit=1");
    expect(await does("GET", `/advisor/chats?before=${encodeURIComponent(newest.last_at)}`)).toMatchObject([{ id: savings }]);
    expect(await call(ana, "GET", "/advisor/chats?before=yesterday")).toMatchObject({ status: 422 });
    expect(await call(ana, "POST", "/advisor/messages", { chatId: "1", question: "a", answer: "b", askedAt: 1 })).toMatchObject({ status: 422 });

    // An installed app from before chats: goes on with the last one, and shows everything as one conversation.
    await does("POST", "/advisor/messages", { question: "From an old app", answer: "Welcome.", askedAt: Date.now() });
    expect((await said(loan)).at(-1)).toEqual(["assistant", "Welcome."]);
    expect((await does("GET", "/advisor/messages?limit=2")).map((m: any) => m.content)).toEqual(["Welcome.", "From an old app"]);
    expect(await does("GET", "/advisor/messages")).toHaveLength(8);

    // Somebody else, who knows the address.
    expect((await call(ben, "GET", "/advisor/chats")).data).toEqual([]);
    expect(await call(ben, "GET", `/advisor/chats/${loan}`)).toMatchObject({ status: 404, error: "We couldn't find this chat." });
    await call(ben, "DELETE", `/advisor/chats/${loan}`);
    await call(ben, "DELETE", "/advisor/messages");
    expect(await said(loan)).toHaveLength(6);

    await does("DELETE", `/advisor/chats/${loan}`);
    expect(await call(ana, "GET", `/advisor/chats/${loan}`)).toMatchObject({ status: 404 });
    expect(await does("GET", "/advisor/chats")).toMatchObject([{ id: savings }]);
    await does("DELETE", "/advisor/messages");
    expect(await does("GET", "/advisor/chats")).toEqual([]);
  });

  it("common questions: the same for everybody, counted without a name", async () => {
    const id = randomUUID();
    sql(`INSERT INTO admin.faq (country, items) VALUES ('MU', '[{"id": "${id}", "topic": "Borrowing", "question": "Why so?", "answer": "Because it is."}]'), ('KE', '[]')`);
    expect((await call(null, "GET", "/faqs?country=MU")).data).toEqual([{ id, topic: "Borrowing", question: "Why so?", answer: "Because it is." }]);
    expect((await call(null, "GET", "/faqs?country=KE")).data).toEqual([]);
    expect(await call(null, "GET", "/faqs?country=mu")).toMatchObject({ status: 422 });
    await does("POST", `/faqs/${id}/use`, { asked: false });
    await does("POST", `/faqs/${id}/use`, { asked: true });
    await does("POST", `/faqs/${randomUUID()}/use`, { asked: true });
    expect(sql("SELECT string_agg(faq_id || ' ' || opened || ' ' || asked, ',') FROM admin.faq_use")).toBe(`${id} 1 1`);
  });

  it("Ficium's offers: on show for their days, counted without a name, and kept with the request that began from one", async () => {
    const [car, over] = [randomUUID(), randomUUID()];
    const post = (id: string, from: string, until: string) => `{"id": "${id}", "category": "vehicle", "product": "leasing", "title": "A car", "text": "Say which car.", "amount": 800000, "term": 60, "from": "${from}", "until": "${until}"}`;
    sql(`INSERT INTO admin.offer_post (country, categories, posts) VALUES ('MU', '[{"code": "home", "label": "Home"}, {"code": "vehicle", "label": "Vehicle"}]',
      '[${post(car, "2026-01-01T00:00:00Z", "2099-01-01T00:00:00Z")}, ${post(over, "2026-01-01T00:00:00Z", "2026-01-15T00:00:00Z")}]')`);
    const shown = (await call(null, "GET", "/offer-posts?country=MU")).data;
    expect(shown).toMatchObject({ categories: [{ code: "vehicle", label: "Vehicle" }], posts: [{ id: car, product: "leasing", amount: 800000 }] });
    expect(shown.posts).toHaveLength(1);
    expect((await call(null, "GET", "/offer-posts?country=KE")).data).toEqual({ categories: [], posts: [] });
    await does("POST", "/offer-posts/counts", { events: [{ post: car, what: "viewed", first: true }, { post: car, what: "viewed" }, { post: car, what: "opened" }, { post: over, what: "opened" }] });
    expect(await call(ana, "POST", "/offer-posts/counts", { events: [{ post: car, what: "bought" }] })).toMatchObject({ status: 422 });
    expect(await call(null, "POST", "/offer-posts/counts", { events: [{ post: car, what: "opened" }] })).toMatchObject({ status: 401 });

    for (const id of [car, car, over]) await does("POST", `/offer-posts/${id}/saved`);
    expect(await does("GET", "/offer-posts/saved")).toEqual([car]);
    await does("DELETE", `/offer-posts/${car}/saved`);
    expect(await does("GET", "/offer-posts/saved")).toEqual([]);
    await does("POST", `/offer-posts/${car}/saved`);

    const from = async (postId: string) => (await does("POST", "/requests", { productType: "leasing", amount: 800000, purpose: "Purpose: car", preferredTermMonths: 60, postId })).id;
    const [asked, unknown] = [await from(car), await from(randomUUID())];
    expect(sql(`SELECT coalesce(post_id::text, '-') FROM public.requests WHERE id = '${asked}'`)).toBe(car);
    expect(sql(`SELECT coalesce(post_id::text, '-') FROM public.requests WHERE id = '${unknown}'`)).toBe("-");
    expect(JSON.parse(sql("SELECT public.admin_offer_post_stats()")).posts).toEqual({ [car]: { viewed: 2, people: 1, opened: 1, saved: 1, shared: 0, played: 0, finished: 0, asked: 1, answered: 0, accepted: 0, done: 0 } });
    expect(await call(ana, "POST", "/requests", { productType: "leasing", amount: 800000, purpose: "x", preferredTermMonths: 60, postId: "x" })).toMatchObject({ status: 422 });
    sql(`DELETE FROM public.requests WHERE id IN ('${asked}', '${unknown}')`);   // the tests below count hers
  });

  it("a joint request: who it waits for, and the partner sees it, by name", async () => {
    // Not an operation of /api/v1: the server reads these itself, so it needs its own rights to the tables.
    const ask = async (who: string | null, query: string) => {
      const r = await fetch(`${base}/api/request-actions?${query}`, { headers: who ? { Authorization: `Bearer ${token(who)}` } : {} });
      return { status: r.status, ...((await r.json()) as { data?: any }) };
    };
    const id = (await does("POST", "/requests", { productType: "leasing", amount: 800000, purpose: "Purpose: car", preferredTermMonths: 60, joint: true })).id;
    const invited = `SELECT public.create_request_invitation('${id}', '${ana}', '${ben}@example.test', sha256('a-link'::bytea), NULL, 'email', 'co_applicant', NULL, NULL, 7)`;
    sql(invited);
    expect(await ask(ana, `action=joint&requestId=${id}`)).toMatchObject({ status: 200, data: { invitation: { email: `${ben}@example.test`, status: "pending" }, people: [] } });
    expect(await ask(ben, `action=joint&requestId=${id}`)).toMatchObject({ status: 404 });
    expect(await ask(ben, "action=couple")).toMatchObject({ status: 200, data: { couple: null, pendingInvitationsReceived: [{ request_id: id }] } });
    expect(await ask(null, "action=invitation-preview&token=a-link")).toMatchObject({ status: 200, data: { inviterFirstName: "Anna", request: { amount: 800000 } } });

    sql(`SET session_replication_role = replica; INSERT INTO public.request_participant (request_id, client_id, role, is_initiator, consent_state, consented_at)
         VALUES ('${id}', '${ben}', 'co_applicant', false, 'consented', now()) ON CONFLICT DO NOTHING`);
    expect((await ask(ana, `action=joint&requestId=${id}`)).data.people).toEqual([{ role: "co_applicant", name: "Ben Other" }]);
    expect(sql("SELECT has_table_privilege('service_role', 'public.clients', 'SELECT')")).toBe("f");   // names and email, not the whole person
    sql(`SET session_replication_role = replica; DELETE FROM public.request_participant WHERE request_id = '${id}'; DELETE FROM public.request_invitation WHERE request_id = '${id}'; DELETE FROM public.requests WHERE id = '${id}'`);
  });

  it("offers, preferences, and what the phone app reports", async () => {
    expect(await does("GET", "/offers")).toEqual(expect.any(Array));
    expect(await does("GET", "/market-preferences")).toBeNull();
    await does("PATCH", "/market-preferences", { categories: ["rates"], currencies: ["USD"], scopes: ["local"], defaultMode: "finance" });
    expect(await does("GET", "/market-preferences")).toMatchObject({ categories: ["rates"], default_mode: "finance" });
    await does("POST", "/app/version", { platform: "android", version: "1.2.3", build: "45" });
    await does("POST", "/app/error", { platform: "android", version: "1.2.3", kind: "error", fingerprint: "abcdef0123456789", message: "x is undefined", location: "a.js:1", route: "/requests" });
    await does("POST", "/activity", { event: "login" });
    await does("POST", "/activity", { event: "bid_accepted", bidId: randomUUID(), requestId: request });
    expect(await call(ana, "POST", "/activity", { event: "bank_approved" })).toMatchObject({ status: 422 });
  });

  it("another borrower gets nothing of it, whatever they ask for", async () => {
    const theirs = async (method: string, path: string, body?: unknown) => (await call(ben, method, path, body)).data;
    const before = sql(`SELECT md5(string_agg(r::text, '|' ORDER BY r::text)) FROM public.requests r WHERE client_id = '${ana}'`);
    expect(await call(ben, "GET", `/requests/${request}`)).toMatchObject({ status: 404 });
    expect(await theirs("GET", "/requests")).toEqual([]);
    expect(await theirs("POST", `/requests/${request}/cancel`)).toMatchObject({ ok: false });
    expect((await call(ben, "PATCH", `/requests/${request}/sharing`, { consent: true, fields: ["full_name"] })).data?.ok).not.toBe(true);
    expect(await theirs("GET", `/requests/${request}/messages/${bank}`)).toEqual([]);
    expect(sql(`SELECT md5(string_agg(r::text, '|' ORDER BY r::text)) FROM public.requests r WHERE client_id = '${ana}'`)).toBe(before);

    expect(await theirs("GET", "/vault/documents")).toEqual([]);
    expect(await theirs("GET", `/vault/documents/${document}`)).toBeNull();
    expect(await call(ben, "GET", `/vault/documents/${document}/link`)).toMatchObject({ status: 404 });
    await call(ben, "DELETE", `/vault/documents/${document}`);
    await call(ben, "DELETE", `/vault/documents/${document}?neverUploaded=true`);
    expect(sql(`SELECT count(*) FROM public.client_vault_document WHERE id = '${document}' AND deleted_at IS NULL`)).toBe("1");

    expect(await theirs("GET", "/dossier")).toMatchObject({ dossier: null, loans: [], assets: null });
    expect(await theirs("GET", "/finance/snapshot")).toBeNull();
    expect(await theirs("GET", "/market-preferences")).toBeNull();
    expect((await theirs("GET", "/activity")).every((e: any) => !/financial|request/.test(e.event_label))).toBe(true);
    expect(await theirs("GET", "/profile")).toMatchObject({ user_id: ben, full_name: "Ben Other" });
  });

  it("the database itself answers nobody but this API", async () => {
    const direct = async (path: string, headers: Record<string, string>, method = "GET") => {
      const r = await fetch(`http://127.0.0.1:${(front.address() as AddressInfo).port}/rest/v1${path}`, { method, headers });
      return { status: r.status, code: ((await r.json()) as { code?: string }).code };
    };
    const refused = { status: 403, code: "PT403" };
    const session = { authorization: `Bearer ${token(ana)}` };
    expect(await direct("/requests", session)).toEqual(refused);
    expect(await direct("/requests", { ...session, "x-ficium-key": "a guess" })).toEqual(refused);
    expect(await direct("/rpc/our_api_key", session, "POST")).toEqual(refused);
    expect(await direct("/app_release_policy", {})).toEqual(refused);
    expect((await direct("/requests", { authorization: `Bearer ${token(randomUUID(), { role: "service_role" })}` })).status).toBe(200);
  });

  it("a new key, made while the server runs, goes unnoticed", async () => {
    sql("DELETE FROM private.our_api_key");
    expect(await does("GET", "/requests")).toHaveLength(2);
    expect(sql("SELECT count(*) FROM private.our_api_key")).toBe("1");
  });

  it("a deleted document is hidden, and kept", async () => {
    await does("DELETE", `/vault/documents/${document}`);
    expect(await does("GET", "/vault/documents")).toEqual([]);
    expect(sql(`SELECT deleted_at IS NOT NULL AND retain_until > now() + interval '4 years' FROM public.client_vault_document WHERE id = '${document}'`)).toBe("t");
  });

  it("stops one caller that hammers it, and nobody else", async () => {
    const carl = randomUUID();
    let last = 200;
    for (let i = 0; i < 320 && last !== 429; i++) last = (await call(carl, "POST", "/dossier/preview", {})).status;
    expect(last).toBe(429);
    expect((await call(ben, "GET", "/role")).status).toBe(200);
  }, 30_000);

  it("every operation was used above", () => {
    const all = OPERATIONS.map((o) => `${o.method} ${o.path.replace(/:[a-z]+/g, ":id")}`).sort();
    expect([...tried].sort()).toEqual([...new Set(all)]);
  });
});

it("runs where it must", () => {
  if (process.env.V1_REQUIRED) expect(V1_DB && V1_REST && V1_JWT_SECRET).toBeTruthy();
});
