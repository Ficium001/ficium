/** A date the bank and the client both go by, so always in the bank's own time: "Mon 11 Jan". */
export const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-GB", { timeZone: "Indian/Mauritius", weekday: "short", day: "numeric", month: "short" }).replace(",", "");
