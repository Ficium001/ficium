/**
 * What every bank reads about a request before the borrower accepts an offer. Made here, from the
 * request's own figures, so nothing about who the borrower is can be slipped into it.
 */
import { formatProductType } from "../../src/shared/lib/productType.js";

/** Where the client is, and what their amounts are in. */
interface Home { country: string; name: string; currency: string }
const money = (n: number, currency: string, home: Home) =>
  new Intl.NumberFormat(`en-${home.country}`, { style: "currency", currency, maximumFractionDigits: 0 }).format(n);

interface Ask { amount: number; currency?: string; purpose: string; preferredTermMonths: number; maxRate?: number | null; decisionDeadline?: string | null }

function wishes(a: Ask): string[] {
  return [
    `Preferred term: ${a.preferredTermMonths} months.`,
    ...(a.maxRate ? [`Max rate: ${a.maxRate}% a year.`] : []),
    ...(a.purpose ? [`Purpose: ${a.purpose}.`] : []),
    ...(a.decisionDeadline ? [`Decision needed by ${a.decisionDeadline}.`] : []),
  ];
}

export function briefFor(a: Ask & { productType: string }, home: Home): string {
  return [`${home.name} client seeking ${formatProductType(a.productType)} of ${money(a.amount, a.currency ?? home.currency, home)}.`, ...wishes(a)].join(" ");
}

export function portfolioBriefFor(
  a: Ask & { allocationMode: "client_specified" | "institution_decides"; allocations: { productType: string; amount: number | null }[] },
  home: Home,
): string {
  const split = a.allocations.map((l) =>
    `${formatProductType(l.productType)}: ${l.amount != null ? money(l.amount, home.currency, home) : "amount at institution's discretion"}`);
  return [
    `${home.name} client seeking a mixed-portfolio placement totalling ${money(a.amount, home.currency, home)}.`,
    `Requested split — ${split.join("; ")}.`,
    a.allocationMode === "institution_decides"
      ? "Client is open to the institution proposing the final split."
      : "Client has specified the exact split above.",
    ...wishes(a),
  ].join(" ");
}
