import { describe, expect, it } from "vitest";
import { findClaims } from "./check-claims.mjs";

describe("check-claims", () => {
  it.each([
    '"All 14+ verified institutions on the platform can see it."',
    '"All major Mauritian banks"',
    '"Bids in as little as 24 hours"',
    '"First bid within 24 hours"',
    "Providers typically respond within 24 hours.",
    "Waiting for offers · usually within 24h",
    "Approval typically takes 5–10 business days.",
    'value: "MUR 2.3B", label: "In bids placed"',
    'value: "4.9 ★"',
    "Good. You qualify for competitive offers.",
    "you're likely to receive competitive offers",
    '"Bank-grade security, FSC-compliant, your data never sold."',
    'desc: "Earn guaranteed returns"',
    'desc: "Enhanced returns with protection"',
    'desc: "Compare lowest mortgage rates"',
    'desc: "Best rates for your dream car"',
    'desc: "High interest savings account"',
    'title="Deposits with real yield"',
    "Banks see a profile like this as low risk.",
    "Banks will see this as high risk.",
    "A few changes would get you better offers.",
    "Banks prefer below 40%.",
    "Healthy — lenders prefer below 35%",
    "Putting in more of your own usually brings better offers.",
    "Banks are about to compete for you.",
  ])("refuses %s", (line) => expect(findClaims(line)).not.toHaveLength(0));

  it.each([
    "{bidCount} offers received",
    "`Providers can answer until ${fmtDate(request.decisionDeadline)}.`",
    "Relist to reopen bidding for 14 days.",
    "{ value: 7, label: '5+ years' }",
    'amount: "MUR 2,500,000"',
    "The link expires in 1 hour.",
    '{ key: "rate", label: "Lowest rate" }',
    "A chance of a higher return always comes with more risk.",
    "Banks see both incomes and what you both repay.",
    '// it once said "14+ institutions"',
  ])("allows %s", (line) => expect(findClaims(line)).toEqual([]));
});
