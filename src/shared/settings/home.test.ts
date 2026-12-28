import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/api", () => ({ api: { get } }));

const MU = { country: "MU", name: "Mauritius", currency: "MUR", timezone: "Indian/Mauritius", dialCode: "230", mobileLengths: [8], mobileStarts: ["5"], mobileExample: "5XXX XXXX", idName: "NIC" };
const KE = { country: "KE", name: "Kenya", currency: "KES", timezone: "Africa/Nairobi", dialCode: "254", mobileLengths: [9], mobileStarts: ["7", "1"], mobileExample: "7XX XXX XXX", idName: "national ID" };

/** The app opening again: nothing in memory, what is on the device stays. */
async function open(countries: unknown) {
  vi.resetModules();
  get.mockResolvedValue({ data: countries });
  return { ...(await import("./home")), ...(await import("@/shared/lib/format")) };
}
beforeEach(() => { localStorage.clear(); get.mockReset(); });

describe("the home market", () => {
  it("is Mauritius while there is nothing else", async () => {
    const app = await open([MU]);
    await app.settleHome();
    expect(app.formatHome(1250000)).toBe("Rs 1,250,000");
    expect(app.formatAmount(5000)).toBe("MUR 5,000");
  });

  it("follows the account, open or not, and is remembered", async () => {
    let app = await open([MU]);
    app.goHome(KE);
    expect(app.formatHome(250000)).toBe("KES 250,000");
    expect(app.formatAmount(5000)).toBe("KES 5,000");
    app = await open([MU]);          // Kenya is paused: not on the list
    expect(app.homeCurrency()).toBe("KES");
    await app.settleHome();
    expect(app.homeCurrency()).toBe("KES");
  });

  it("starts in the country of a site that has only one", async () => {
    const app = await open([KE]);
    await app.settleHome();
    expect(app.home().name).toBe("Kenya");
  });

  it("stays as it is when the server can't be read, or says nonsense", async () => {
    for (const answer of [null, [], [{ country: "Kenya" }], [{ ...KE, currency: "shillings" }]]) {
      const app = await open(answer);
      await app.settleHome();
      app.goHome(answer);
      expect(app.home()).toEqual(MU);
    }
  });
});
