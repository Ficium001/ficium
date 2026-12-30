/**
 * @module shared/platform/config
 * Public configuration that differs per environment (UAT, production).
 *
 * On Cloudflare, one build is promoted unchanged from UAT to production, so
 * these values cannot be baked in at build time. The deploy step writes
 * /config.js for the target environment (scripts/write-runtime-config.mjs),
 * which index.html loads before the app. Locally and in the native
 * build, /config.js is the empty default in public/ and the VITE_
 * build values are used instead.
 *
 * Public values only: everything here is readable by anyone who opens the
 * page. The deploy script refuses anything that looks like a secret.
 */
import type { CountrySite } from "./countrySite";
import { isNativeApp } from "./runtime";

export type PublicConfig = {
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  portalUrl?: string;
  publicAppUrl?: string;
  /** On a country's own web address: where the main site is, to go back to it. */
  mainAppUrl?: string;
  /** What the country list calls the main site. */
  mainSiteName?: string;
  sites?: CountrySite[];
};

declare global {
  interface Window {
    __FICIUM_CONFIG__?: PublicConfig;
  }
}

const runtime: PublicConfig =
  (typeof window !== "undefined" && window.__FICIUM_CONFIG__) || {};

function pick(runtimeValue: string | undefined, buildValue: unknown): string | undefined {
  if (runtimeValue) return runtimeValue;
  return typeof buildValue === "string" && buildValue ? buildValue : undefined;
}

/** Checked when built or deployed (scripts/country-sites.mjs). */
declare const __COUNTRY_SITES__: CountrySite[];
export const countrySites: readonly CountrySite[] = runtime.sites ?? (typeof __COUNTRY_SITES__ === "undefined" ? [] : __COUNTRY_SITES__);

/** Which site the phone app is on. The web needs no memory: each site has its own address. */
export const SITE_KEY = "ficium-site";

function currentSite(): CountrySite | null {
  if (typeof window === "undefined" || !countrySites.length) return null;
  if (!isNativeApp()) return countrySites.find((s) => s.appUrl === window.location.origin) ?? null;
  try {
    const chosen = window.localStorage.getItem(SITE_KEY);
    return countrySites.find((s) => s.country === chosen) ?? null;
  } catch {
    return null;
  }
}

/** The country site this app is talking to. Null: the main one. Decided once, when the app opens. */
export const site: CountrySite | null = currentSite();

const main: PublicConfig = {
  supabaseUrl: pick(runtime.supabaseUrl, import.meta.env.VITE_SUPABASE_URL),
  supabasePublishableKey: pick(runtime.supabasePublishableKey, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  portalUrl: pick(runtime.portalUrl, import.meta.env.VITE_PORTAL_URL),
  publicAppUrl: pick(runtime.publicAppUrl, import.meta.env.VITE_PUBLIC_APP_URL),
};

/** On a country's site every address is that site's. One it lacks stays unset: never the main site's. */
export const config: Readonly<PublicConfig> = Object.freeze(
  site ? { supabaseUrl: site.supabaseUrl, supabasePublishableKey: site.supabasePublishableKey, portalUrl: site.portalUrl, publicAppUrl: site.appUrl } : main,
);

/** The main site in the country list. No address: unknown here, so it isn't offered on the web. */
export const mainSite = Object.freeze({
  name: pick(runtime.mainSiteName, import.meta.env.VITE_MAIN_SITE_NAME) ?? "Mauritius",
  appUrl: pick(runtime.mainAppUrl, undefined) ?? (site ? undefined : main.publicAppUrl),
});
