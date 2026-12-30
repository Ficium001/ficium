import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { mapApiBid, type Acceptance, type Bid, type RequestDetail } from "@/individual/requests/api/requests";

const mutate = vi.fn();
let result: { data?: { ok: boolean; error?: string }; isError?: boolean } = {};
vi.mock("@/individual/requests/hooks/useRequests", () => ({ useAfterAccept: () => ({ mutate, isPending: false, isError: false, ...result }) }));
import { AfterAccept, RefusedNotice } from "./AfterAccept";

const bid = (name: string, rate: number, expires = "2099-01-15T10:00:00Z"): Bid => mapApiBid({
  id: name, request_id: "r", institution_id: name, institution_name: name, rate, rate_type: "fixed", amount_offered: 300000, term_months: 36, expires_at: expires });
const REQUEST = { id: "r", productType: "personal_loan", amount: 300000, preferredTermMonths: 36, status: "accepted" } as RequestDetail;
const accepted = (over: Partial<Acceptance> = {}): Acceptance => ({
  bid: bid("Blue Bay Bank", 0.0825), dueAt: "2099-01-12T19:59:59Z", contactDays: 3, answer: null, reason: null, money: null, askMoney: false, ...over });
const show = (over: Partial<Acceptance> = {}, held: Bid[] = []) =>
  render(<MemoryRouter><AfterAccept request={REQUEST} acceptance={accepted(over)} held={held} /></MemoryRouter>).container.textContent;

beforeEach(() => { mutate.mockReset(); result = {}; });

describe("after accepting an offer", () => {
  it("waiting: by when the bank answers, that it can say no, and what is on hold", () => {
    const text = show({}, [bid("Coral Bank", 0.0875), bid("Ended Bank", 0.09, "2020-01-01T00:00:00Z")]);
    expect(text).toMatch(/Blue Bay Bank is checking your file/);
    expect(text).toMatch(/due by Mon 12 Jan/);
    expect(text).toMatch(/can still say no/);
    expect(text).toMatch(/Coral Bank/);
    expect(text).not.toMatch(/Ended Bank/);
  });

  it("late: says so, and offers the way out", () => {
    expect(show({ dueAt: "2020-01-06T19:59:59Z" })).toMatch(/hasn't answered yet.*You can wait, or change your mind/);
  });

  it("changing your mind is asked twice", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "I changed my mind" }));
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Leave this offer" }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({ outcome: "withdrawn", amount: undefined });
  });

  it("a bank side that gives no date: nothing is promised and nothing can be undone", () => {
    const text = show({ dueAt: null });
    expect(text).not.toMatch(/due|changed my mind/);
  });

  it("yes: when it calls, and the terms to check before signing", () => {
    const text = show({ answer: "confirmed" });
    expect(text).toMatch(/Blue Bay Bank said yes/);
    expect(text).toMatch(/within 3 business days/);
    expect(text).toMatch(/8\.25%/);
    expect(text).toMatch(/don't sign it/);
    expect(screen.queryByRole("button", { name: "I changed my mind" })).toBeNull();
  });

  it("the money: three answers, and a different amount needs a figure", () => {
    show({ answer: "confirmed", askMoney: true });
    fireEvent.click(screen.getByRole("button", { name: "A different amount" }));
    expect(screen.getByRole("button", { name: "Tell the bank" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("How much did you receive?"), { target: { value: "280,000" } });
    fireEvent.click(screen.getByRole("button", { name: "Tell the bank" }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({ outcome: "money_different", amount: 280000 });
  });

  it("shows why something was refused", () => {
    result = { data: { ok: false, error: "The bank has already said yes." } };
    show();
    expect(screen.getByRole("alert").textContent).toBe("The bank has already said yes.");
  });

  it("no: the reason in words, never a code", () => {
    const { container } = render(<RefusedNotice acceptance={accepted({ answer: "declined", reason: "repayments_too_high" })} left={1} />);
    expect(container.textContent).toMatch(/can't go ahead this time.*repayments too high for the income/);
    expect(render(<RefusedNotice acceptance={accepted({ answer: "declined", reason: "new_code" })} left={0} />).container.textContent).toMatch(/another reason/);
  });
});
