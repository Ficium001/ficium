import { describe, expect, it } from "vitest";
import { matchFaqs } from "./matchFaqs";

const faqs = ["Can I repay a loan early?", "What is a fixed deposit?", "What if I need my money before a fixed deposit ends?", "What is a debt-to-income ratio?", "Does Ficium cost me anything?", "Does a longer loan cost less?"]
  .map((question, i) => ({ id: `${i}`, topic: "T", question, answer: "A" }));
const found = (typed: string) => matchFaqs(typed, faqs).map((f) => f.question);

describe("common questions while typing", () => {
  it("finds them by their words, half-typed or in the plural", () => {
    expect(found("repay early")).toEqual(["Can I repay a loan early?"]);
    expect(found("what are fixed deposits")).toEqual(["What is a fixed deposit?", "What if I need my money before a fixed deposit ends?"]);
    expect(found("debt to inco")).toEqual(["What is a debt-to-income ratio?"]);
  });

  it("offers nothing for what only Fixie can answer, or for words that say nothing", () => {
    for (const typed of ["", "how much can I", "How much could I borrow?", "Review my income and spending", "I earn 60,000 and pay 8,000 for a car loan, what house could I buy?"]) expect(found(typed), typed).toEqual([]);
  });
});
