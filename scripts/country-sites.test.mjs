// @vitest-environment node
import { describe, expect, it } from "vitest";
import { countrySites } from "./country-sites.mjs";

const ke = {
  country: "KE", name: "Kenya", appUrl: "https://ke.example.net/", supabaseUrl: "https://db.ke.example.net",
  supabasePublishableKey: "sb_publishable_ke",
};
const parse = (...list) => countrySites(JSON.stringify(list));

describe("country sites", () => {
  it("none is fine", () => {
    expect(countrySites(undefined)).toEqual([]);
    expect(countrySites(" ")).toEqual([]);
  });
  it("the API is at the site's own address unless said", () => {
    expect(parse(ke)[0]).toMatchObject({ appUrl: "https://ke.example.net", apiUrl: "https://ke.example.net" });
  });
  it.each([
    ["http", { ...ke, supabaseUrl: "http://db.ke.example.net" }],
    ["a secret key", { ...ke, supabasePublishableKey: "sb_secret_x" }],
    ["a missing address", { ...ke, supabaseUrl: undefined }],
    ["an unknown field", { ...ke, serviceKey: "x" }],
    ["a country by name", { ...ke, country: "Kenya" }],
  ])("refuses %s", (_, site) => expect(() => parse(site)).toThrow());
  it("refuses two countries on one database", () => {
    expect(() => parse(ke, { ...ke, country: "TZ", appUrl: "https://tz.example.net" })).toThrow(/same supabaseUrl/);
  });
});
