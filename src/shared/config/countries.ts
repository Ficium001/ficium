/**
 * What sign-up asks for, per country. Only Mauritius is live; the sign-up
 * screens read everything country-specific from here (dialling code, mobile
 * rule, accepted IDs, code channels), so adding a country is a new entry,
 * not new screens.
 *
 * Next step (planned): serve this from the app admin site (App admin ›
 * Countries) instead of shipping it in the build.
 */

export type IdDocument = {
  id: "national_id" | "passport";
  label: string;          // tab label on the scan screen
  title: string;          // "Scan the front of your NIC"
  who: string;            // who it is for
  shape: "card" | "page"; // frame on the camera
  /** Shows the number with the middle hidden. */
  mask: (n: string) => string;
};

export type Country = {
  code: string;           // ISO 3166-1 alpha-2
  name: string;
  dial: string;           // "+230"
  mobile: { placeholder: string; pattern: RegExp; hint: string; group: (digits: string) => string };
  ids: IdDocument[];
  channels: { sms: boolean; whatsapp: boolean };
  minAge: number;
};

const maskMiddle = (n: string) =>
  n.length <= 4 ? n : `${n[0]}${"•".repeat(Math.max(0, n.length - 4))}${n.slice(-3)}`;

export const MAURITIUS: Country = {
  code: "MU",
  name: "Mauritius",
  dial: "+230",
  mobile: {
    placeholder: "5XXX XXXX",
    pattern: /^5\d{7}$/,
    hint: "8 digits, starts with 5",
    group: (d) => (d.length > 4 ? `${d.slice(0, 4)} ${d.slice(4, 8)}` : d),
  },
  ids: [
    { id: "national_id", label: "NIC", title: "Scan the front of your NIC", who: "Citizens of Mauritius", shape: "card", mask: maskMiddle },
    { id: "passport", label: "Passport", title: "Scan your passport photo page", who: "Residents who aren't citizens", shape: "page", mask: maskMiddle },
  ],
  channels: { sms: true, whatsapp: false },
  minAge: 18,
};

/** The countries people can sign up in. One live country ⇒ no country screen. */
export const LIVE_COUNTRIES: Country[] = [MAURITIUS];

/** Digits of a local mobile number, with spaces, dashes and the dialling code removed. */
export function localDigits(country: Country, input: string): string {
  let d = input.replace(/[^\d+]/g, "");
  const dial = country.dial.replace("+", "");
  if (d.startsWith(`+${dial}`)) d = d.slice(dial.length + 1);
  else if (d.startsWith(`00${dial}`)) d = d.slice(dial.length + 2);
  return d.replace(/\D/g, "");
}

/** E.164 (+2305XXXXXXX), or null when it isn't a valid mobile for the country. */
export function toE164(country: Country, input: string): string | null {
  const d = localDigits(country, input);
  return country.mobile.pattern.test(d) ? `${country.dial}${d}` : null;
}

/** Whole years between an ISO date of birth and today. null if not a date. */
export function ageFrom(isoDob: string, today = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDob);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < mo || (today.getMonth() + 1 === mo && today.getDate() < d)) age--;
  return age >= 0 && age < 130 ? age : null;
}
