/**
 * @module shared/settings/home
 * The client's home market: the country their account is in, whose money, clock and phone numbers the app uses.
 * Set at sign-up and never changed (clients.home_market). Kept on the device, so the next start is right at once.
 *
 * Read it when something is shown (home(), homeCurrency()), never into a constant of a module: it can change when
 * somebody signs in. HomeGate then draws every screen again.
 */
import { useSyncExternalStore } from "react";
import { api } from "@/shared/lib/api";

export type Home = {
  country: string;
  /** As clients.country says it. */
  name: string;
  currency: string;
  timezone: string;
  dialCode: string;
  /** Digits of a mobile number, without the country code or a leading 0. */
  mobileLengths: number[];
  /** What they start with. Empty: anything. */
  mobileStarts: string[];
  /** How one is written, e.g. "5XXX XXXX". */
  mobileExample: string;
  /** What people there call their ID card. */
  idName: string;
};

const MAURITIUS: Home = {
  country: "MU", name: "Mauritius", currency: "MUR", timezone: "Indian/Mauritius",
  dialCode: "230", mobileLengths: [8], mobileStarts: ["5"], mobileExample: "5XXX XXXX", idName: "NIC",
};
const KEY = "ficium-home";

/** What the server or this device says, or null when it isn't a country we can use. */
export function parseHome(v: unknown): Home | null {
  const h = v as Partial<Home> | null;
  if (!h || !/^[A-Z]{2}$/.test(h.country ?? "") || !/^[A-Z]{3}$/.test(h.currency ?? "") || !h.name || !h.timezone) return null;
  return {
    country: h.country!, name: h.name, currency: h.currency!, timezone: h.timezone, dialCode: h.dialCode ?? "",
    mobileLengths: h.mobileLengths?.length ? h.mobileLengths : [6, 7, 8, 9, 10, 11, 12], mobileStarts: h.mobileStarts ?? [],
    mobileExample: h.mobileExample ?? "", idName: h.idName || "ID card",
  };
}

function saved(): Home | null {
  try { return parseHome(JSON.parse(window.localStorage.getItem(KEY) ?? "null")); } catch { return null; }
}

let now: Home = saved() ?? MAURITIUS;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const home = (): Home => now;
export const homeCurrency = (): string => now.currency;
/** In front of an amount: "Rs", or the currency's code where the sign is shared by many. */
export const homeSign = (): string => (now.currency === "MUR" ? "Rs" : now.currency);
/** English, with the country's way of writing numbers and dates. */
export const locale = (): string => `en-${now.country}`;
export const useHome = (): Home => useSyncExternalStore(subscribe, home, home);

export function setHome(next: Home): void {
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  now = next;
  try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* right until the app closes */ }
  listeners.forEach((l) => l());
}

let countries: Promise<Home[]> | null = null;
/** The countries open on this site. Empty when they can't be read: asked again next time. */
export function openCountries(): Promise<Home[]> {
  countries ??= api.get<unknown[]>("/countries").then(({ data }) => {
    const list = (Array.isArray(data) ? data : []).map(parseHome).filter((h) => h !== null);
    if (!list.length) countries = null;
    return list;
  });
  return countries;
}

/** At the start: the newest rules of the country this device is in, or the first one when it is in none. */
export async function settleHome(): Promise<void> {
  const list = await openCountries();
  const same = list.find((h) => h.country === now.country);
  if (same) setHome(same);
  else if (list.length && !saved()) setHome(list[0]);
}

/** Signed in: the country of the account, open or not. */
export function goHome(account: unknown): void {
  const mine = parseHome(account);
  if (mine) setHome(mine);
}
