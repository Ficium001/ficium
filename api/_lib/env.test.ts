// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { Env, missingSettings } from "./env.js";
import { sendMail } from "./mail.js";
import { extractIdFields } from "../_kyc/claudeVision.js";

const set = (v: Record<string, string>) => { for (const [k, x] of Object.entries(v)) vi.stubEnv(k, x); };
const base = { ANTHROPIC_API_KEY: "k", RESEND_API_KEY: "k", APP_SERVICE_SECRET: "k", AWS_ACCESS_KEY_ID: "k", AWS_SECRET_ACCESS_KEY: "k", CRON_SECRET: "k", PUBLIC_APP_URL: "https://x.example.net" };
const none = { SITE_COUNTRY: "", AI_ENABLED: "", EMAIL_ENABLED: "", KYC_AWS_REGION: "", KYC_LIVENESS_REGION: "", KYC_FACE_COLLECTION_ID: "" };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("a country's own site", () => {
  it("the main site works as before", () => {
    set({ ...base, ...none });
    expect(missingSettings()).toEqual([]);
    expect(Env.anthropicApiKey()).toBe("k");
    expect(Env.kycAwsRegion()).toBe("ap-south-1");
  });

  it("nothing goes abroad by default, even with the keys there", async () => {
    set({ ...base, ...none, SITE_COUNTRY: "KE" });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(Env.anthropicApiKey()).toBe("");
    expect(() => Env.kycAwsRegion()).toThrow(/KYC_AWS_REGION/);
    expect(() => Env.kycLivenessRegion()).toThrow();
    expect(() => Env.kycFaceCollectionId()).toThrow();
    expect(await extractIdFields("aWQ=")).toEqual({ confidence: "low" });
    expect(await sendMail({ to: "a@example.net", subject: "s", paragraphs: [], button: { label: "b", href: "https://x" } })).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
    expect(missingSettings().sort()).toEqual(["AI_ENABLED", "EMAIL_ENABLED", "KYC_AWS_REGION", "KYC_FACE_COLLECTION_ID", "KYC_LIVENESS_REGION"]);
  });

  it("what is switched off needs no key; what is switched on does", () => {
    set({ ...base, SITE_COUNTRY: "KE", AI_ENABLED: "false", EMAIL_ENABLED: "true", ANTHROPIC_API_KEY: "", RESEND_API_KEY: "", KYC_AWS_REGION: "af-south-1", KYC_LIVENESS_REGION: "eu-west-1", KYC_FACE_COLLECTION_ID: "ke" });
    expect(missingSettings()).toEqual(["RESEND_API_KEY"]);
    expect(Env.kycAwsRegion()).toBe("af-south-1");
  });

  it("refuses a country it can't read", () => {
    set({ ...base, ...none, SITE_COUNTRY: "Kenya" });
    expect(() => Env.anthropicApiKey()).toThrow(/SITE_COUNTRY/);
  });
});
