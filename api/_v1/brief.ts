/**
 * What every bank reads about a request before the borrower accepts an offer. Made here, from the
 * request's own figures, so nothing about who the borrower is can be slipped into it.
 */
import { formatProductType } from "../../src/shared/lib/format.js";

const money = (n: number, currency = "MUR") =>
  new Intl.NumberFormat("en-MU", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);

interface Ask { amount: number; currency?: string; purpose: string; preferredTermMonths: number; maxRate?: number | null; decisionDeadline?: string | null }

function wishes(a: Ask): string[] {
  return [
    `Preferred term: ${a.preferredTermMonths} months.`,
    ...(a.maxRate ? [`Max rate: ${a.maxRate}% a year.`] : []),
    ...(a.purpose ? [`Purpose: ${a.purpose}.`] : []),
    ...(a.decisionDeadline ? [`Decision needed by ${a.decisionDeadline}.`] : []),
  ];
}

export function briefFor(a: Ask & { productType: string }): string {
  return [`Mauritius client seeking ${formatProductType(a.productType)} of ${money(a.amount, a.currency)}.`, ...wishes(a)].join(" ");
}

export function portfolioBriefFor(
  a: Ask & { allocationMode: "client_specified" | "institution_decides"; allocations: { productType: string; amount: number | null }[] },
): string {
  const split = a.allocations.map((l) =>
    `${formatProductType(l.productType)}: ${l.amount != null ? money(l.amount) : "amount at institution's discretion"}`);
  return [
    `Mauritius client seeking a mixed-portfolio placement totalling ${money(a.amount)}.`,
    `Requested split — ${split.join("; ")}.`,
    a.allocationMode === "institution_decides"
      ? "Client is open to the institution proposing the final split."
      : "Client has specified the exact split above.",
    ...wishes(a),
  ].join(" ");
}
