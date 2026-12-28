/**
 * The bank APIs we talk to (ficium-infra ADR 0001 and 0012).
 *
 * "shared" is the API the banks use together, set by the INTEGRATION_* variables as before. A bank in
 * BANKS_OWN_API has its own copy of the bank API, on its own database:
 *
 *   BANKS_OWN_API=absa,mcb                              which banks (their portal address part)
 *   BANK_API_URL=https://{bank}-api.ficium.net          where each one is
 *   BANK_COUNTRIES=absa:KE,mcb:MU                       whose requests each one gets; one not named gets all
 *   BANK_KEY_ROOT=<secret>[,<previous secret>]          what each bank's keys are derived from
 *
 * A copy holds only the keys derived for it, so what leaks from one bank opens nothing of another. The first
 * root signs; every root is accepted, so a root is replaced without a gap. Where a bank is, is a setting and
 * never data: no event, admin or database row can send a client's identity to another address.
 */
import { createHmac } from "node:crypto";
import { Env } from "../env.js";

export const SHARED = "shared";

export interface BankApi {
  name: string;
  eventsUrl: string;
  eventsKey: string;       // signs what we send it
  verifyKeys: string[];    // signs what it sends us
  acceptUrl: string;
  documentsUrl: string;
  callKey: string;         // signs the acceptance and document calls
  country?: string;        // whose requests it gets; not set: every country's
}

/** b2i: events to the bank. i2b: events from it. accept: the calls. */
export const bankKey = (root: string, use: "b2i" | "i2b" | "accept", bank: string): string =>
  createHmac("sha256", root).update(`${use}:${bank}`).digest("hex");

const SLUG = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;

export function parseBanks(list: string, pattern: string, roots: string[]): BankApi[] {
  const names = list.split(",").map((s) => s.trim()).filter(Boolean);
  if (!names.length) return [];
  for (const n of names) if (!SLUG.test(n) || n === SHARED) throw new Error(`BANKS_OWN_API: "${n}" is not a bank`);
  if (new Set(names).size !== names.length) throw new Error("BANKS_OWN_API names a bank twice");
  if (!roots.length || roots.some((r) => r.length < 32)) throw new Error("BANK_KEY_ROOT must be set, 32 characters or more");
  return names.map((name) => {
    const base = serviceUrl(pattern, name);
    return {
      name,
      eventsUrl: `${base}/integration/v1/events`,
      eventsKey: bankKey(roots[0], "b2i", name),
      verifyKeys: roots.map((r) => bankKey(r, "i2b", name)),
      acceptUrl: `${base}/integration/v1/acceptances`,
      documentsUrl: `${base}/integration/v1/deal-documents/uploads`,
      callKey: bankKey(roots[0], "accept", name),
    };
  });
}

/** https, or http inside Railway's own encrypted network. The bank's name must be part of the host. */
function serviceUrl(pattern: string, bank: string): string {
  let u: URL;
  try { u = new URL(pattern.replace("{bank}", bank)); } catch { throw new Error("BANK_API_URL is not a URL"); }
  const internal = u.protocol === "http:" && u.hostname.endsWith(".railway.internal");
  if ((u.protocol !== "https:" && !internal) || u.username || u.password || u.search || u.hash || u.pathname !== "/"
      || !/^https?:\/\/[^/]*\{bank\}[^/]*\/?$/.test(pattern)) {
    throw new Error("BANK_API_URL must be https (or http on *.railway.internal) with {bank} in the host, such as https://{bank}-api.ficium.net");
  }
  return u.origin;
}

/** absa:KE,mcb:MU. A mistake stops everything rather than send a client's request to another country's bank. */
export function parseBankCountries(list: string, banks: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of list.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [, bank, country] = /^([a-z][a-z0-9-]*):([A-Z]{2})$/.exec(part) ?? [];
    if (!bank || !country) throw new Error(`BANK_COUNTRIES: "${part}" must look like absa:KE`);
    if (!banks.includes(bank)) throw new Error(`BANK_COUNTRIES: "${bank}" is not in BANKS_OWN_API`);
    if (out[bank]) throw new Error(`BANK_COUNTRIES names "${bank}" twice`);
    out[bank] = country;
  }
  return out;
}

export function ownCopies(): BankApi[] {
  const banks = parseBanks(Env.banksOwnApi(), Env.bankApiUrl(), Env.bankKeyRoots());
  const countries = parseBankCountries(Env.bankCountries(), banks.map((b) => b.name));
  return banks.map((b) => (countries[b.name] ? { ...b, country: countries[b.name] } : b));
}

/** The shared API. Null when this environment has none. */
export function sharedApi(): BankApi | null {
  const eventsUrl = Env.integrationPeerUrl(), eventsKey = Env.integrationB2iSigningKey();
  const verifyKeys = Env.integrationI2bVerifyKeys();
  if (!eventsUrl && !verifyKeys.length && !Env.integrationAcceptUrl()) return null;
  return {
    name: SHARED, eventsUrl, eventsKey, verifyKeys,
    acceptUrl: Env.integrationAcceptUrl(), documentsUrl: Env.integrationDocumentsUrl(), callKey: Env.integrationAcceptSigningKey(),
  };
}

export const bankApi = (name: string): BankApi | null =>
  name === SHARED ? sharedApi() : ownCopies().find((b) => b.name === name) ?? null;

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };

/** The API that holds a bid, and the institution that must answer for it. */
export async function apiOfBid(db: unknown, bidId: string): Promise<{ api: BankApi | null; institutionId: string | null }> {
  const { data, error } = await (db as Rpc).rpc("integration_bank_of_bid", { p_bid: bidId });
  if (error) throw new Error(`bank_of_bid: ${error.message}`);
  const d = data as { bank: string; institution_id: string | null };
  return { api: bankApi(d.bank), institutionId: d.institution_id };
}
