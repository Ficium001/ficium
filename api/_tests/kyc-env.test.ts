import { afterEach, describe, expect, it, vi } from "vitest";
import { Env } from "../_lib/env.js";

afterEach(() => vi.unstubAllEnvs());

describe("KYC region and collection settings", () => {
  it("default to today's values (UAT)", () => {
    vi.stubEnv("KYC_AWS_REGION", "");
    vi.stubEnv("KYC_LIVENESS_REGION", "");
    vi.stubEnv("KYC_FACE_COLLECTION_ID", "");
    expect(Env.kycAwsRegion()).toBe("ap-south-1");
    expect(Env.kycLivenessRegion()).toBe("ap-south-1");
    expect(Env.kycFaceCollectionId()).toBe("ficium-kyc-faces");
  });

  it("let production use its own region and collection, liveness separately", () => {
    vi.stubEnv("KYC_AWS_REGION", "ap-southeast-1");
    vi.stubEnv("KYC_LIVENESS_REGION", "ap-south-1");
    vi.stubEnv("KYC_FACE_COLLECTION_ID", "ficium-kyc-faces-prd");
    expect(Env.kycAwsRegion()).toBe("ap-southeast-1");
    expect(Env.kycLivenessRegion()).toBe("ap-south-1");
    expect(Env.kycFaceCollectionId()).toBe("ficium-kyc-faces-prd");
  });

  it("fail closed on malformed values", () => {
    vi.stubEnv("KYC_AWS_REGION", "singapore");
    expect(() => Env.kycAwsRegion()).toThrow(/not an AWS region/);
    vi.stubEnv("KYC_FACE_COLLECTION_ID", "faces/../other");
    expect(() => Env.kycFaceCollectionId()).toThrow(/invalid/);
  });
});
