import { describe, expect, it, vi } from "vitest";
import { SIGNATURE_HEADER, verify } from "@ficium/contract";
import { acceptViaContract, toLegacyReveal, type AcceptanceDeps, type Prepared } from "./acceptance";

const KEY = "accept-key-test";
const PREP: Prepared = {
  anon_borrower_id: "00000000-0000-4000-8000-000000000002",
  released_identity: { full_name: "Jane Doe", email: "jane@example.com" },
  consent_ref: "consent_0123456789abcdef",
};
const RESPONSE = {
  bid_id: "00000000-0000-4000-8000-000000000010", request_id: "00000000-0000-4000-8000-000000000001",
  pipeline_id: "ede0eaef-e443-492f-ab8b-81763af5c379",
  institution: { institution_id: "f192050a-dfdd-4da7-874e-c3db88f11e41", name: "MCB", contact_email: "mcbadmin@mcb.mu",
                 contact_phone: "+23058610490", legal_name: "MCB", contact_person: "MCB Admin", logo_url: null,
                 contact_within_business_days: 3 as unknown },
  deal: { amount: 3000000, rate: 0.08, term_months: 240, rate_type: "fixed" },
};

function deps(over: Partial<AcceptanceDeps> = {}) {
  const completed: Array<[string, string, string | null]> = [];
  const d: AcceptanceDeps = {
    prepare: vi.fn(async () => PREP),
    complete: vi.fn(async (ref, o, i) => void completed.push([ref, o, i])),
    fetchFn: vi.fn(async () => new Response(JSON.stringify(RESPONSE), { status: 200 })) as unknown as typeof fetch,
    url: "https://portal.test/integration/v1/acceptances",
    signingKey: KEY, institutionId: null,
    ...over,
  };
  return { d, completed };
}
const run = (d: AcceptanceDeps) => acceptViaContract(d, "client-1", RESPONSE.request_id, RESPONSE.bid_id);

describe("acceptViaContract", () => {
  it("sends only the released fields, signed with the acceptance key, keyed by the consent ref", async () => {
    const { d, completed } = deps();
    const out = await run(d);
    expect(out.status).toBe(200);
    const [, init] = (d.fetchFn as any).mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body.released_identity).toEqual(PREP.released_identity);
    expect(init.headers["Idempotency-Key"]).toBe(PREP.consent_ref);
    verify(init.headers[SIGNATURE_HEADER], init.body, [KEY]);
    expect(completed).toEqual([[PREP.consent_ref, "accepted", RESPONSE.institution.institution_id]]);
  });

  it("sends the others on a joint request too, and nothing outside the contract about them", async () => {
    const others = [{ role: "co_applicant", released_identity: { full_name: "Dev Doe", email: "dev@example.com" } }];
    const { d } = deps({ prepare: vi.fn(async () => ({ ...PREP, co_applicants: others })) });
    expect((await run(d)).status).toBe(200);
    expect(JSON.parse((d.fetchFn as any).mock.calls[0][1].body).co_applicants).toEqual(others);
    const alone = deps({ prepare: vi.fn(async () => ({ ...PREP, co_applicants: null })) });
    expect((await run(alone.d)).status).toBe(200);
    expect(JSON.parse((alone.d.fetchFn as any).mock.calls[0][1].body)).not.toHaveProperty("co_applicants");
    const odd = deps({ prepare: vi.fn(async () => ({ ...PREP, co_applicants: [{ role: "co_applicant", released_identity: { full_name: "Dev", employer: "X" } }] })) });
    expect((await run(odd.d)).status).toBe(422);
    expect(odd.completed).toEqual([[PREP.consent_ref, "refused", null]]);
  });

  it("names the institution on the stored bid after acceptance, and a failure there never undoes it", async () => {
    const revealInstitution = vi.fn(async () => { throw new Error("db down"); });
    const { d, completed } = deps({ revealInstitution });
    const out = await run(d);
    expect(out.status).toBe(200);
    expect(revealInstitution).toHaveBeenCalledWith(RESPONSE.bid_id, "MCB", null);
    expect(completed).toEqual([[PREP.consent_ref, "accepted", RESPONSE.institution.institution_id]]);
  });

  it("believes only the institution whose offer it is", async () => {
    const mine = deps({ institutionId: RESPONSE.institution.institution_id });
    expect((await run(mine.d)).status).toBe(200);
    const other = deps({ institutionId: "00000000-0000-4000-8000-0000000000ff" });
    expect((await run(other.d)).status).toBe(502);
    expect(other.completed).toEqual([[PREP.consent_ref, "failed", null]]);
  });

  it("does not name anyone when the portal refused", async () => {
    const revealInstitution = vi.fn(async () => undefined);
    const { d } = deps({ revealInstitution, fetchFn: vi.fn(async () => new Response("no", { status: 409 })) as unknown as typeof fetch });
    await run(d);
    expect(revealInstitution).not.toHaveBeenCalled();
  });

  it("gives the browser exactly the legacy shape", async () => {
    const out = await run(deps().d);
    expect(out.reveal).toEqual({
      institution_id: RESPONSE.institution.institution_id, institution_name: "MCB", legal_name: "MCB",
      contact_person: "MCB Admin", contact_email: "mcbadmin@mcb.mu", contact_phone: "+23058610490", logo_url: null,
      contact_within_business_days: 3, pipeline_id: RESPONSE.pipeline_id,
      answer_due_at: null, rate: 0.08, rate_type: "fixed", amount_offered: 3000000, term_months: 240,
    });
    expect(toLegacyReveal(RESPONSE)).toEqual(out.reveal);
  });

  it("a lost reply is marked failed so the retry re-sends the same call (portal replays its answer)", async () => {
    const { d, completed } = deps({ fetchFn: vi.fn(async () => { throw new Error("timeout"); }) as unknown as typeof fetch });
    const out = await run(d);
    expect(out.status).toBe(502);
    expect(completed).toEqual([[PREP.consent_ref, "failed", null]]);
  });

  it.each([[409, "refused"], [403, "refused"], [500, "failed"], [503, "failed"]])("portal %i is recorded as %s", async (code, outcome) => {
    const { d, completed } = deps({ fetchFn: vi.fn(async () => new Response('{"error":"x"}', { status: code })) as unknown as typeof fetch });
    const out = await run(d);
    expect(out.status).toBe(code);
    expect(completed[0][1]).toBe(outcome);
  });

  it("never sends a body outside the contract", async () => {
    const { d, completed } = deps({ prepare: vi.fn(async () => ({ ...PREP, released_identity: { email: "x@example.com" } })) });
    const out = await run(d);  // no full_name: the contract requires it
    expect(out.status).toBe(422);
    expect(d.fetchFn).not.toHaveBeenCalled();
    expect(completed[0][1]).toBe("refused");
  });

  it("rejects a portal answer outside the contract", async () => {
    const { d, completed } = deps({ fetchFn: vi.fn(async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch });
    expect((await run(d)).status).toBe(502);
    expect(completed[0][1]).toBe("failed");
  });

  it.each([["not the request owner", 403], ["request not found", 404], ["no name on file: identity cannot be released", 422]])(
    "prepare error '%s' -> %i, nothing sent", async (m, code) => {
      const { d } = deps({ prepare: vi.fn(async () => { throw new Error(m); }) });
      expect((await run(d)).status).toBe(code);
      expect(d.fetchFn).not.toHaveBeenCalled();
    });
});

describe("the bank's contact time", () => {
  it.each([[3, 3], [1, 1], [30, 30], [undefined, null], [null, null], [0, null], [31, null], ["2", null], [2.5, null]])(
    "%s is shown as %s", (sent, shown) => {
      const r = { ...RESPONSE, institution: { ...RESPONSE.institution, contact_within_business_days: sent } };
      expect(toLegacyReveal(r).contact_within_business_days).toBe(shown);
    });
});
