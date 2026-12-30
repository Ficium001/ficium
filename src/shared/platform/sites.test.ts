import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ on: true }));
vi.mock("./runtime", () => ({ isNativeApp: () => native.on }));

const KE = {
  country: "KE", name: "Kenya", appUrl: "https://ke.example.net", apiUrl: "https://api.ke.example.net",
  supabaseUrl: "https://db.ke.example.net", supabasePublishableKey: "sb_publishable_ke",
};
const main = { supabaseUrl: "https://db.example.net", supabasePublishableKey: "sb_publishable_main", portalUrl: "https://portal.example.net", publicAppUrl: "https://app.example.net" };

async function open(sites: unknown[] | undefined, chosen?: string) {
  vi.resetModules();
  window.__FICIUM_CONFIG__ = { ...main, sites } as never;
  if (chosen) localStorage.setItem("ficium-site", chosen);
  return { ...(await import("./config")), ...(await import("./endpoints")), ...(await import("./sites")) };
}

beforeEach(() => { native.on = true; localStorage.clear(); });
afterEach(() => { delete window.__FICIUM_CONFIG__; });

describe("country sites", () => {
  it("asks nothing while there is one site", async () => {
    const app = await open(undefined);
    expect(app.siteChoices()).toEqual([]);
    expect(app.config).toEqual(main);
  });

  it("starts on the main site", async () => {
    const app = await open([KE]);
    expect(app.site).toBeNull();
    expect(app.config.supabaseUrl).toBe(main.supabaseUrl);
    expect(app.siteChoices().map((c) => c.name)).toEqual(["Mauritius", "Kenya"]);
  });

  it("on a country's site, every address is that site's and none is the main one's", async () => {
    const app = await open([KE], "KE");
    expect(app.apiUrl("/api/v1")).toBe("https://api.ke.example.net/api/v1");
    expect(app.publicUrl("/x")).toBe("https://ke.example.net/x");
    expect(app.trustedLinkOrigin()).toBe(KE.appUrl);
    expect(app.config.supabaseUrl).toBe(KE.supabaseUrl);
    expect(app.config.portalUrl).toBeUndefined();
    expect(JSON.stringify(app.config)).not.toContain("//db.example.net");
  });

  it("a country that isn't on the list can't choose an address", async () => {
    const app = await open([KE], "https://evil.example");
    expect(app.site).toBeNull();
    expect(app.config.supabaseUrl).toBe(main.supabaseUrl);
    app.goToSite("ZZ");
    expect(localStorage.getItem("ficium-site")).toBe("https://evil.example"); // untouched, and still ignored
  });

  it("web: the address says which site it is, whatever is saved", async () => {
    native.on = false;
    expect((await open([KE], "KE")).site).toBeNull();
    const here = { ...KE, appUrl: window.location.origin };
    const app = await open([here]);
    expect(app.site?.country).toBe("KE");
    expect(app.apiUrl("/api/v1")).toBe("/api/v1");
    expect(app.siteChoices().map((c) => c.name)).toEqual(["Kenya"]); // the main address wasn't given
  });
});
