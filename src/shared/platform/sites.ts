/**
 * @module shared/platform/sites
 * Moving between the main site and a country's own. Only signed-out screens offer it: an account lives on one site.
 */
import { SITE_KEY, countrySites, mainSite, site } from "./config";
import { isNativeApp } from "./runtime";

export type SiteChoice = { country: string; name: string };

/** The main site: "" is not a country, so it can never match one. */
const MAIN = "";
export const currentChoice = site?.country ?? MAIN;

/** What the client can choose. Empty while there is one site only: then there is nothing to ask. */
export function siteChoices(): SiteChoice[] {
  if (!countrySites.length) return [];
  const main = isNativeApp() || mainSite.appUrl ? [{ country: MAIN, name: mainSite.name }] : [];
  return [...main, ...countrySites.map(({ country, name }) => ({ country, name }))];
}

/** Goes to that site. The app starts again there, so nothing it holds in memory goes along. */
export function goToSite(country: string): void {
  if (country === currentChoice) return;
  const next = countrySites.find((s) => s.country === country);
  if (country !== MAIN && !next) return;
  if (isNativeApp()) {
    if (next) window.localStorage.setItem(SITE_KEY, next.country);
    else window.localStorage.removeItem(SITE_KEY);
    window.location.reload();
    return;
  }
  const url = next?.appUrl ?? mainSite.appUrl;
  if (url) window.location.assign(`${url}${window.location.pathname}`);
}
