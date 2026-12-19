import { beforeEach, describe, expect, it, vi } from "vitest";

// Existing borrowers get their KYC documents in the vault on first visit, and
// nobody can get another borrower's files copied into theirs.

const UID = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const SID = "33333333-3333-4333-8333-333333333333";

let pending: Record<string, unknown>[] = [];
const copies: string[][] = [];
const rpcs: { fn: string; args: any }[] = [];

vi.mock("../_lib/appSettings.js", async (orig) => {
  const real: any = await orig();
  return { ...real, appSettings: async () => ({ ...real.SETTING_DEFAULTS }), setting: async (k: string) => real.SETTING_DEFAULTS[k] };
});
vi.mock("../_kyc/db.js", () => ({
  supabaseQuery: vi.fn(async () => []),
  supabaseRpc: vi.fn(async (fn: string, args: any) => {
    if (fn === "kyc_vault_pending") return { ok: true, data: pending };
    rpcs.push({ fn, args }); return { ok: true, data: args.p_docs?.length ?? 0 };
  }),
  supabaseInsert: vi.fn(), supabaseWrite: vi.fn(async () => true),
}));
vi.mock("../_kyc/storage.js", () => ({
  copyObject: vi.fn(async (...a: string[]) => { copies.push(a); return true; }),
  listObjects: vi.fn(), removeObjects: vi.fn(), putObject: vi.fn(),
}));

const sub = (over: Record<string, unknown> = {}) => ({
  submission_id: SID, document_type: "national_id",
  id_document_path: `${UID}/id-1.jpg`, proof_of_address_path: `${UID}/proof_of_address-1.pdf`, permit_path: null, ...over,
});

describe("vault sync for existing borrowers", () => {
  beforeEach(() => { pending = []; copies.length = 0; rpcs.length = 0; });

  it("files the latest verified submission's ID and proof of address", async () => {
    pending = [sub()];
    const { syncKycToVault } = await import("../_kyc/vaultSync");
    expect(await syncKycToVault(UID)).toBe(2);
    expect(copies.map((c) => c[3])).toEqual([`${UID}/kyc/${SID}/nic.jpg`, `${UID}/kyc/${SID}/proof_of_address.pdf`]);
    expect(rpcs[0]!.fn).toBe("kyc_vault_file");
  });

  it("does nothing when the DB says nothing is pending (filed, rejected or never submitted)", async () => {
    const { syncKycToVault } = await import("../_kyc/vaultSync");
    expect(await syncKycToVault(UID)).toBe(0);
    expect(copies).toEqual([]);
  });

  it("never copies a file outside the borrower's own folder", async () => {
    const { fileKycInVault } = await import("../_kyc/verify");
    const n = await fileKycInVault(UID, SID, {
      documentType: "national_id",
      idPath: `${OTHER}/id-1.jpg`, poaPath: `${UID}/../${OTHER}/poa.pdf`, permitPath: `_staging/x.jpg`,
    });
    expect(n).toBe(0); expect(copies).toEqual([]); expect(rpcs).toEqual([]);
  });
});
