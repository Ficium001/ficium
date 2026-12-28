import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StepsBar, whereItIs, type BankStep } from "./StepsBar";

const NOW = Date.parse("2027-01-04T08:00:00Z");
const step = (label: string, status: BankStep["status"], dueAt: string | null = null): BankStep => ({ label, status, dueAt });

describe("where a deal is", () => {
  const steps = [step("Your documents", "completed"), step("Your offer", "active", "2027-01-07T08:00:00Z"), step("Property checks", "awaiting_approval"), step("Payout", "pending")];
  it("names the step, says how many there are and when it should be done", () =>
    expect(whereItIs(steps, false, 0, NOW)).toEqual({ at: "Step 2 of 4", now: "Your offer and 1 more at the same time, expected by Thu, 7 Jan." }));
  it("is honest when it is late, and never shows a percentage", () => {
    const said = whereItIs([step("Suitability", "active", "2027-01-01T08:00:00Z")], false, 0, NOW).now;
    expect(said).toBe("Suitability. It is taking longer than planned.");
    expect(renderToString(<StepsBar steps={steps} over={false} />)).not.toContain("%");
  });
  it("says that the bank is at work when the step is one it keeps to itself", () =>
    expect(whereItIs([step("One", "completed"), step("Two", "pending")], false, 0, NOW)).toEqual({ at: "1 of 2 steps done", now: "The bank is working on your request." }));
  it("says when it is the client's turn, not that the bank is late", () => {
    const late = [step("Your documents", "active", "2027-01-01T08:00:00Z"), step("Payout", "pending")];
    expect(whereItIs(late, false, 2, NOW)).toEqual({ at: "Step 1 of 2", now: "The bank is waiting for 2 documents from you." });
    expect(whereItIs(late, false, 1, NOW).now).toBe("The bank is waiting for a document from you.");
    expect(whereItIs(late, true, 1, NOW).now).toBe("");
  });
  it("when it is over, counts what was done", () => {
    expect(whereItIs([step("One", "completed")], true, 0, NOW).at).toBe("All steps done");
    expect(whereItIs([step("One", "completed"), step("Two", "skipped")], true, 0, NOW)).toEqual({ at: "1 of 2 steps done", now: "" });
    expect(renderToString(<StepsBar steps={[]} over />)).toBe("");
  });
});
