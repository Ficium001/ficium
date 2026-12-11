/**
 * @module shared/platform/config
 * Public configuration that differs per environment (UAT, production).
 *
 * On Cloudflare, one build is promoted unchanged from UAT to production, so
 * these values cannot be baked in at build time. The deploy step writes
 * /config.js for the target environment (scripts/write-runtime-config.mjs),
 * which index.html loads before the app. Locally, on Vercel and in the
 * native build, /config.js is the empty default in public/ and the VITE_
 * build values are used instead.
 *
 * Public values only: everything here is readable by anyone who opens the
 * page. The deploy script refuses anything that looks like a secret.
 */
export type PublicConfig = {
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  portalUrl?: string;
  publicAppUrl?: string;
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

export const config: Readonly<PublicConfig> = Object.freeze({
  supabaseUrl: pick(runtime.supabaseUrl, import.meta.env.VITE_SUPABASE_URL),
  supabasePublishableKey: pick(runtime.supabasePublishableKey, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY),
  portalUrl: pick(runtime.portalUrl, import.meta.env.VITE_PORTAL_URL),
  publicAppUrl: pick(runtime.publicAppUrl, import.meta.env.VITE_PUBLIC_APP_URL),
});
