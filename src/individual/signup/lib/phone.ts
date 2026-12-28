/**
 * Mobile numbers of the client's country (shared/settings/home). Sign-up asks for a mobile only, because it will
 * receive sign-in codes by SMS / WhatsApp.
 */
import { home, type Home } from "@/shared/settings/home";

/** The digits typed, without spaces, the country code (+230, 00230) or the 0 people dial at home. */
function digitsOf(input: string, h: Home): string {
  let d = input.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.startsWith(`+${h.dialCode}`) ? d.slice(1 + h.dialCode.length) : "";   // another country's
  else if (d.startsWith("00")) d = d.startsWith(`00${h.dialCode}`) ? d.slice(2 + h.dialCode.length) : "";
  d = d.replace(/\D/g, "");
  return d.startsWith("0") && !h.mobileStarts.some((s) => s.startsWith("0")) ? d.slice(1) : d;
}

export function isMobile(input: string, h = home()): boolean {
  const d = digitsOf(input, h);
  return h.mobileLengths.includes(d.length) && (!h.mobileStarts.length || h.mobileStarts.some((s) => d.startsWith(s)));
}

/** E.164 (+2305XXXXXXX), or null when it isn't a mobile there. */
export function toE164(input: string, h = home()): string | null {
  return h.dialCode && isMobile(input, h) ? `+${h.dialCode}${digitsOf(input, h)}` : null;
}

/** Spaced like the country's example while typing, and never longer than a number there. */
export function formatMobile(input: string, h = home()): string {
  let rest = digitsOf(input, h).slice(0, Math.max(...h.mobileLengths));
  const parts: string[] = [];
  for (const { length } of h.mobileExample.split(" ").slice(0, -1)) {
    if (rest.length <= length || !length) break;
    parts.push(rest.slice(0, length));
    rest = rest.slice(length);
  }
  return [...parts, rest].join(" ");
}
