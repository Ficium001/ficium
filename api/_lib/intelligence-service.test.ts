import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ market: {} as object, patterns: [] as object[] }));
vi.mock("./db.js", () => ({ getServiceDb: () => ({
  rpc: async () => ({ data: db.market, error: null }), from: () => ({ select: async () => ({ data: db.patterns }) }),
}) }));
import { IntelligenceService } from "./intelligence-service.js";

const rate = (product_type: string, bid_count: number) =>
  ({ product_type, bid_count, request_count: bid_count, min_rate_pct: 7, max_rate_pct: 9, avg_rate_pct: 8, p25_rate_pct: 7.5, p75_rate_pct: 8.5 });
const won = (product_type: string, total_acceptances: number) =>
  ({ product_type, total_acceptances, avg_winning_rate_pct: 7.7, min_winning_rate_pct: 7, avg_winning_amount: 300000, avg_winning_term_months: 36, rate_vs_market_avg_pct: -0.3 });
const banks = (product_type: string, active_institutions: number) => ({ product_type, active_institutions, avg_bids_per_request: 1 });
const asked = (product_type: string, total_requests: number) =>
  ({ product_type, total_requests, open_requests: 1, avg_amount: 5000, median_amount: 5000, avg_term_months: 24, close_rate_pct: 0 });

describe("a figure about the market needs a market", () => {
  beforeEach(() => IntelligenceService.invalidate());

  it("one offer is not an average: not on a screen, not in what Fixie is told", async () => {
    db.market = { marketRates: [rate("personal_loan", 1)], acceptanceIntel: [won("personal_loan", 1)], competitiveness: [banks("personal_loan", 1)] };
    db.patterns = [asked("savings_plan", 1)];
    const intel = await IntelligenceService.fetch();
    expect(intel).toMatchObject({ marketRates: [], acceptanceIntel: [], requestPatterns: [] });
    expect(intel.summary).not.toMatch(/8%|7\.7%|5,000/);
  });

  it("many offers from two banks still give each other away; ten from three do not", async () => {
    db.market = { marketRates: [rate("personal_loan", 40), rate("mortgage", 10), rate("leasing", 9)], acceptanceIntel: [won("personal_loan", 40), won("mortgage", 10)],
      competitiveness: [banks("personal_loan", 2), banks("mortgage", 3), banks("leasing", 5)] };
    db.patterns = [asked("mortgage", 10), asked("leasing", 9)];
    const intel = await IntelligenceService.fetch();
    expect(intel.marketRates.map((r) => r.product_type)).toEqual(["mortgage"]);
    expect(intel.acceptanceIntel.map((r) => r.product_type)).toEqual(["mortgage"]);
    expect(intel.requestPatterns.map((r) => r.product_type)).toEqual(["mortgage"]);
    expect(intel.summary).toContain("mortgage: avg 8% APR");
  });
});
