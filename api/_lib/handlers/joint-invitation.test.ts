import { afterEach, describe, expect, it } from "vitest";
import { appBaseUrl } from "./joint-invitation.js";

describe("invitation link base", () => {
  afterEach(() => { delete process.env.PUBLIC_APP_URL; });

  it("never points at the retired Vercel site", () => {
    expect(appBaseUrl(null)).toBe("https://app.ficium.net");
  });
  it("uses the web app the request came from, if it is ours", () => {
    expect(appBaseUrl("https://app-uat.ficium.net")).toBe("https://app-uat.ficium.net");
  });
  it("ignores an origin that is not ours", () => {
    expect(appBaseUrl("https://evil.example")).toBe("https://app.ficium.net");
    expect(appBaseUrl("capacitor://localhost")).toBe("https://app.ficium.net");
  });
  it("prefers PUBLIC_APP_URL when set", () => {
    process.env.PUBLIC_APP_URL = "https://app-uat.ficium.net/";
    expect(appBaseUrl("https://app.ficium.net")).toBe("https://app-uat.ficium.net");
  });
});
