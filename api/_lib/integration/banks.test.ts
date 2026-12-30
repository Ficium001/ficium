import { afterEach, describe, expect, it, vi } from "vitest";
import { apiOfBid, bankApi, bankKey, ownCopies, parseBankCountries, parseBanks } from "./banks";

const ROOT = "r".repeat(40), OLD = "o".repeat(40), URL_ = "https://{bank}-api.example.net";
afterEach(() => vi.unstubAllEnvs());

describe("banks on their own API", () => {
  it("each has its own address and its own keys, one per use", () => {
    const [a, b] = parseBanks("absa, mcb", URL_, [ROOT]);
    expect(a).toMatchObject({ name: "absa", eventsUrl: "https://absa-api.example.net/integration/v1/events",
      acceptUrl: "https://absa-api.example.net/integration/v1/acceptances", documentsUrl: "https://absa-api.example.net/integration/v1/deal-documents/uploads" });
    expect(new Set([a.eventsKey, a.callKey, ...a.verifyKeys, b.eventsKey, b.callKey, ...b.verifyKeys]).size).toBe(6);
  });

  it("the first root signs, the one before is still accepted", () => {
    const [a] = parseBanks("absa", URL_, [ROOT, OLD]);
    expect(a.eventsKey).toBe(bankKey(ROOT, "b2i", "absa"));
    expect(a.verifyKeys).toEqual([bankKey(ROOT, "i2b", "absa"), bankKey(OLD, "i2b", "absa")]);
  });

  it("the derivation is fixed: the bank side and the set-up compute the same", () => {
    expect(bankKey("root", "b2i", "absa")).toBe("6c8823ab8caef7624217532cdbdbf2499c8138217bd5f702385b21977ef76e78");
  });

  it("none is the normal case", () => {
    expect(parseBanks("", "", [])).toEqual([]);
  });

  it.each([
    ["a name that is not one", "Absa!", URL_, [ROOT]],
    ["the shared API's name", "shared", URL_, [ROOT]],
    ["a bank twice", "absa,absa", URL_, [ROOT]],
    ["no root", "absa", URL_, []],
    ["a short root", "absa", URL_, ["short"]],
    ["http outside our network", "absa", "http://{bank}-api.example.net", [ROOT]],
    ["one address for all", "absa", "https://api.example.net", [ROOT]],
    ["the bank only in the path", "absa", "https://api.example.net/{bank}", [ROOT]],
    ["credentials", "absa", "https://u:p@{bank}.example.net", [ROOT]],
  ])("refuses %s", (_what, list, url, roots) => {
    expect(() => parseBanks(list, url, roots)).toThrow();
  });

  it("knows whose requests each bank gets, and all of them where nothing is said", () => {
    vi.stubEnv("BANKS_OWN_API", "absa,mcb"); vi.stubEnv("BANK_API_URL", URL_); vi.stubEnv("BANK_KEY_ROOT", ROOT); vi.stubEnv("BANK_COUNTRIES", "absa:KE");
    expect(ownCopies().map((b) => [b.name, b.country])).toEqual([["absa", "KE"], ["mcb", undefined]]);
    vi.unstubAllEnvs();
  });

  it.each(["absa", "absa:ke", "absa:KEN", "other:KE", "absa:KE,absa:UG"])("refuses the countries %s", (list) => {
    expect(() => parseBankCountries(list, ["absa"])).toThrow();
  });

  it("finds the API of an offer, shared or its own; an unknown bank has none", async () => {
    vi.stubEnv("BANKS_OWN_API", "absa"); vi.stubEnv("BANK_API_URL", URL_); vi.stubEnv("BANK_KEY_ROOT", ROOT);
    vi.stubEnv("INTEGRATION_ACCEPT_URL", "https://shared.example.net/integration/v1/acceptances"); vi.stubEnv("INTEGRATION_ACCEPT_SIGNING_KEY", "k");
    const db = (bank: string) => ({ rpc: async () => ({ data: { bank, institution_id: "i1" }, error: null }) });
    expect((await apiOfBid(db("absa"), "b")).api?.acceptUrl).toBe("https://absa-api.example.net/integration/v1/acceptances");
    expect((await apiOfBid(db("shared"), "b")).api?.acceptUrl).toBe("https://shared.example.net/integration/v1/acceptances");
    expect(await apiOfBid(db("mcb"), "b")).toEqual({ api: null, institutionId: "i1" });
    expect(bankApi("mcb")).toBeNull();
    expect(ownCopies().map((b) => b.name)).toEqual(["absa"]);
  });
});
