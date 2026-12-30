/**
 * api/_lib/loan-calculator.ts
 * The loan calculator Fixie must use. The model chooses the inputs and explains the result; the sums are the
 * app's own (src/shared/lib/finance.ts), never the model's.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { loanForPayment, monthlyRepayment } from "../../src/shared/lib/finance.js";

export const LOAN_TOOL: Anthropic.Tool = {
  name: "loan_calculator",
  description:
    "Exact figures for a loan repaid in equal monthly payments. Give the rate, the term and ONE of loan_amount " +
    "(to get the monthly payment) or monthly_payment (to get how much it can borrow). Returns the loan, the monthly " +
    "payment, the total repaid and the total interest. Fees and insurance are not included.",
  input_schema: {
    type: "object",
    properties: {
      loan_amount:         { type: "number", description: "Amount borrowed, in MUR. Leave out to find it from monthly_payment." },
      monthly_payment:     { type: "number", description: "Monthly payment, in MUR. Leave out to find it from loan_amount." },
      annual_rate_percent: { type: "number", description: "Yearly interest rate in percent: 8.5 means 8.5%." },
      months:              { type: "integer", description: "Term in months: 3 years is 36." },
    },
    required: ["annual_rate_percent", "months"],
    additionalProperties: false,
  },
};

export const LOAN_RULE = `
=== LOAN SUMS: ALWAYS USE THE CALCULATOR ===
Never work out a loan amount, a monthly payment or interest yourself, not even roughly: call loan_calculator and \
use its figures, once for each case you compare. Say which rate and term you used and where the rate comes from: \
the client, an offer, or the market data above. With none of these, ask for the rate, or call it an example. \
Figures in earlier replies may be wrong: calculate again rather than repeat them, and correct them if they differ.`;

const MAX_AMOUNT = 10_000_000_000;
const amount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= MAX_AMOUNT;

/** The figures as text for the model, or what is wrong with the inputs. Never throws. */
export function runLoanTool(input: unknown): { text: string; isError: boolean } {
  const i = (input ?? {}) as Record<string, unknown>;
  const refuse = (text: string) => ({ text, isError: true });
  const { annual_rate_percent: rate, months, loan_amount: loan, monthly_payment: payment } = i;

  if (typeof rate !== "number" || !(rate >= 0 && rate <= 100)) return refuse("annual_rate_percent must be between 0 and 100.");
  if (rate > 0 && rate < 1) return refuse("annual_rate_percent is in percent: write 8.5 for 8.5%, not 0.085.");
  if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > 480) return refuse("months must be a whole number from 1 to 480.");
  if ((loan == null) === (payment == null)) return refuse("Give exactly one of loan_amount or monthly_payment.");
  if (!amount(loan ?? payment)) return refuse("The amount must be a positive number in MUR.");

  const yearly = rate / 100;
  const principal = loan != null ? (loan as number) : loanForPayment(payment as number, yearly, months)!;
  const monthly = payment != null ? (payment as number) : yearly === 0 ? principal / months : monthlyRepayment(principal, yearly, months)!;
  const repaid = monthly * months;
  return {
    isError: false,
    text: JSON.stringify({
      loan_amount_mur: Math.round(principal), monthly_payment_mur: Math.round(monthly), months, annual_rate_percent: rate,
      total_repaid_mur: Math.round(repaid), total_interest_mur: Math.round(repaid - principal),
      note: "Before fees and insurance. The bank's own offer decides.",
    }),
  };
}
