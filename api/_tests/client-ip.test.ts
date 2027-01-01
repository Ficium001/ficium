import { afterEach, describe, expect, it, vi } from "vitest";
import { ipOf } from "../_v1/kernel";

// The activity log's IP address: only Cloudflare's header, and only when only Cloudflare can reach us.
describe("ipOf", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("takes CF-Connecting-IP when TRUST_CF_CONNECTING_IP is true", () => {
    vi.stubEnv("TRUST_CF_CONNECTING_IP", "true");
    expect(ipOf({ "cf-connecting-ip": "203.0.113.7" })).toBe("203.0.113.7");
    expect(ipOf({ "cf-connecting-ip": "2001:db8::1" })).toBe("2001:db8::1");
  });

  it("records nothing when the header could come from the caller", () => {
    vi.stubEnv("TRUST_CF_CONNECTING_IP", "");
    expect(ipOf({ "cf-connecting-ip": "203.0.113.7" })).toBeNull();
  });

  it("never reads X-Forwarded-For, and refuses what is not an IP", () => {
    vi.stubEnv("TRUST_CF_CONNECTING_IP", "true");
    expect(ipOf({ "x-forwarded-for": "198.51.100.1" })).toBeNull();
    expect(ipOf({ "cf-connecting-ip": "1.2.3.4'; DROP TABLE x" })).toBeNull();
    expect(ipOf({ "cf-connecting-ip": ["203.0.113.7", "198.51.100.1"] as unknown as string })).toBeNull();
  });
});
