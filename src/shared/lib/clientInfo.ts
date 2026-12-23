/**
 * Which identifying items providers may see, and when. Ficium's admins decide per item (app admin
 * site, Client information; app settings client_info.<item>):
 *   accepted  only once the client accepts that provider's offer
 *   bid       a provider that bids with its name, if the client chose to share early
 *   posted    every provider, as soon as the request is posted; the client must agree first
 * The screens only say it. The database decides what is sent (guard_client_sharing).
 */
import type { AppSettings } from "@/shared/settings/appSettings";

const CLIENT_ITEMS = {
  full_name: "name", phone: "phone", email: "email", address: "address",
  date_of_birth: "date of birth", document_number: "ID number",
} as const;
export type ClientItem = keyof typeof CLIENT_ITEMS;
const ALL = Object.keys(CLIENT_ITEMS) as ClientItem[];

export function clientItems(s: AppSettings): { posted: ClientItem[]; bid: ClientItem[] } {
  const at = (stage: string) => ALL.filter((k) => s[`client_info.${k}`] === stage);
  return { posted: at("posted"), bid: at("bid") };
}

/** "name, phone and ID number", in a fixed order. */
export function itemWords(items: readonly string[], join = "and"): string {
  const w = ALL.filter((k) => items.includes(k)).map((k) => CLIENT_ITEMS[k]);
  return w.length < 2 ? (w[0] ?? "") : `${w.slice(0, -1).join(", ")} ${join} ${w.at(-1)}`;
}

/** The items not in the list. */
export const otherItems = (items: readonly string[]) => ALL.filter((k) => !items.includes(k));
