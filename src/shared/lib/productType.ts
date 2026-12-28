// Apart from format.ts: our API uses it too, and knows no home market of its own.
/**
 * Map a snake_case product type key to a human-readable label.
 * e.g. "personal_loan" → "Personal Loan"
 */
export function formatProductType(t: string): string {
  const map: Record<string, string> = {
    personal_loan:   "Personal Loan",
    business_loan:   "Business Loan",
    mortgage:        "Mortgage",
    vehicle_loan:    "Vehicle Loan",
    credit_card:     "Credit Card",
    fixed_deposit:   "Fixed Deposit",
    savings_account: "Savings Account",
    investment:      "Investment",
    insurance:       "Insurance",
    other:           "Other",
  };
  return map[t] ?? t.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
