import { afterEach, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

vi.mock("@/shared/lib/supabase", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } } }));
import FacilityCard from "./components/FacilityCard";
import { getPortfolio } from "./api/portfolio";

afterEach(() => vi.unstubAllGlobals());

it("a finished deal reads as the client agreed it: the rate in percent, the product by its name", async () => {
  // As the server sends it: banks give a rate as a fraction (contract, common.v1 rate).
  const facility = { id: "p1", request_id: "r1", bid_id: "b1", status: "completed", deal_amount: 2_500_000, deal_rate: 0.0725, deal_term_months: 240, product_label: "personal_loan", currency: "MUR", institution_name: "Blue Bay Bank", stages: [] };
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: { facilities: [facility] } })));
  const { container } = render(<FacilityCard facility={(await getPortfolio())[0]!} />);
  for (const words of ["Personal Loan", "Blue Bay Bank", "Completed", "MUR 2,500,000", "7.25%", "240 mo"]) expect(container.textContent).toContain(words);
});
