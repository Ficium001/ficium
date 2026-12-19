/**
 * Mauritian mobile numbers: 8 digits starting with 5 (+230 5XXX XXXX).
 * The app signup asks for a mobile only, because it will receive the
 * sign-in codes by SMS / WhatsApp.
 */

/** Digits the user typed, with spaces, dashes and a leading +230 / 00230 removed. */
function mauritianLocalDigits(input: string): string {
  let d = input.replace(/[^\d+]/g, "");
  if (d.startsWith("+230")) d = d.slice(4);
  else if (d.startsWith("00230")) d = d.slice(5);
  return d.replace(/\D/g, "");
}

export function isMauritianMobile(input: string): boolean {
  return /^5\d{7}$/.test(mauritianLocalDigits(input));
}

/** E.164 (+2305XXXXXXX), or null when it isn't a Mauritian mobile. */
export function toE164Mauritius(input: string): string | null {
  const d = mauritianLocalDigits(input);
  return /^5\d{7}$/.test(d) ? `+230${d}` : null;
}

/** "5XXX XXXX" while typing, at most 8 digits. */
export function formatMauritianMobile(input: string): string {
  const d = mauritianLocalDigits(input).slice(0, 8);
  return d.length > 4 ? `${d.slice(0, 4)} ${d.slice(4)}` : d;
}
