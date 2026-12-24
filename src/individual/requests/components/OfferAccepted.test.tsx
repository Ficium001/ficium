import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import OfferAccepted from "./OfferAccepted";

const REVEAL = {
  institution_id: "i", institution_name: "MCB", legal_name: "MCB Ltd", contact_person: "A. Person",
  contact_email: "a@bank.example", contact_phone: "+230 5000 0000", logo_url: null,
};

describe("OfferAccepted", () => {
  it("names the bank and shows how to reach it", () => {
    render(<OfferAccepted bankName="MCB" reveal={REVEAL} kind="loan" onClose={vi.fn()} />);
    expect(screen.getByText(/securely shared with MCB/)).toBeInTheDocument();
    expect(screen.getByText("A. Person")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "a@bank.example" })).toHaveAttribute("href", "mailto:a@bank.example");
    expect(screen.getByRole("link", { name: "+230 5000 0000" })).toHaveAttribute("href", "tel:+230 5000 0000");
    expect(screen.getByText(/loan processing/)).toBeInTheDocument();
  });

  it("still reads as a sentence without the bank's details, and leaves the contact box out", () => {
    render(<OfferAccepted bankName="the bank" reveal={null} kind="loan" onClose={vi.fn()} />);
    expect(screen.getByText(/securely shared with the bank/)).toBeInTheDocument();
    expect(screen.queryByText(/relationship contact/i)).toBeNull();
    expect(document.body.textContent).not.toMatch(/undefined|null/);
  });

  it("does not call a deposit a loan", () => {
    render(<OfferAccepted bankName="MCB" reveal={REVEAL} kind="deposit" onClose={vi.fn()} />);
    expect(document.body.textContent).not.toMatch(/loan|lender/i);
  });

  it.each([[3, "within 3 business days to begin"], [1, "within 1 business day to begin"], [null, "will contact you to begin"], [undefined, "will contact you to begin"]])(
    "states the bank's own contact time, and none when it set none (%s)", (days, words) => {
      render(<OfferAccepted bankName="MCB" reveal={{ ...REVEAL, contact_within_business_days: days }} kind="loan" onClose={vi.fn()} />);
      expect(document.body.textContent?.replace(/\s+/g, " ")).toContain(words);
    });
});
