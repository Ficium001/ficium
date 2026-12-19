import { beforeEach, describe, expect, it, vi } from "vitest";

// The NIC photo scanned at signup is carried to the KYC step so the borrower
// does not scan it twice. These pin who can claim it and for how long.

const UID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "22222222-2222-4222-8222-222222222222";
const now = Date.parse("2026-12-17T12:00:00Z");

let staged: { name: string; created_at: string }[] = [];
let mine: { name: string; created_at: string }[] = [];
const copies: string[][] = [];
const removed: string[][] = [];

vi.mock("../_lib/appSettings.js", async (orig) => {
  const real: any = await orig();
  return { ...real, appSettings: async () => ({ ...real.SETTING_DEFAULTS }), setting: async (k: string) => real.SETTING_DEFAULTS[k] };
});
vi.mock("../_kyc/storage.js", () => ({
  listObjects: vi.fn(async (_b: string, prefix: string) => (prefix === "_staging" ? staged : mine)),
  copyObject: vi.fn(async (...a: string[]) => { copies.push(a); return true; }),
  removeObjects: vi.fn(async (_b: string, keys: string[]) => { removed.push(keys); return true; }),
  putObject: vi.fn(async () => true),
}));

describe("claiming the signup NIC photo", () => {
  beforeEach(() => { staged = []; mine = []; copies.length = 0; removed.length = 0; });

  it("moves a fresh staged photo into the user's own folder and returns the scanned number", async () => {
    staged = [{ name: `${TOKEN}.jpg`, created_at: "2026-12-17T10:00:00Z" }];
    const { claimSignupScan } = await import("../_kyc/signupId");
    const r = await claimSignupScan(UID, { kyc_scan_token: TOKEN, kyc_document_number: "j2808952501f", kyc_document_type: "national_id" }, now);
    expect(r).toEqual({ found: true, idPath: `${UID}/id-signup-${TOKEN}.jpg`, documentNumber: "J2808952501F", documentType: "national_id" });
    expect(copies[0]).toEqual(["kyc-documents", `_staging/${TOKEN}.jpg`, "kyc-documents", `${UID}/id-signup-${TOKEN}.jpg`]);
    expect(removed[0]).toEqual([`_staging/${TOKEN}.jpg`]);
  });

  it("is idempotent once claimed", async () => {
    mine = [{ name: `id-signup-${TOKEN}.jpg`, created_at: "2026-12-17T10:00:00Z" }];
    const { claimSignupScan } = await import("../_kyc/signupId");
    const r = await claimSignupScan(UID, { kyc_scan_token: TOKEN }, now);
    expect(r).toMatchObject({ found: true, idPath: `${UID}/id-signup-${TOKEN}.jpg` });
    expect(copies).toEqual([]);
  });

  it("refuses an expired photo and removes it", async () => {
    staged = [{ name: `${TOKEN}.jpg`, created_at: "2026-12-13T10:00:00Z" }];
    const { claimSignupScan } = await import("../_kyc/signupId");
    expect(await claimSignupScan(UID, { kyc_scan_token: TOKEN }, now)).toEqual({ found: false });
    expect(copies).toEqual([]); expect(removed[0]).toEqual([`_staging/${TOKEN}.jpg`]);
  });

  it("ignores anything that is not a token (no path tricks)", async () => {
    const { claimSignupScan } = await import("../_kyc/signupId");
    for (const t of ["../x", "", 42, `${TOKEN}/../../other`]) {
      expect(await claimSignupScan(UID, { kyc_scan_token: t }, now)).toEqual({ found: false });
    }
    expect(copies).toEqual([]);
  });

  it("drops a malformed document number", async () => {
    staged = [{ name: `${TOKEN}.jpg`, created_at: "2026-12-17T10:00:00Z" }];
    const { claimSignupScan } = await import("../_kyc/signupId");
    const r = await claimSignupScan(UID, { kyc_scan_token: TOKEN, kyc_document_number: "<script>" }, now);
    expect(r).toMatchObject({ found: true });
    expect((r as { documentNumber?: string }).documentNumber).toBeUndefined();
  });
});
