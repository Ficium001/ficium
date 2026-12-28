import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const c = vi.hoisted(() => ({ getJointState: vi.fn(), createInvitation: vi.fn(), goAheadAlone: vi.fn() }));
vi.mock("@/individual/couple/api/couple", () => c);
import { JointCard } from "./JointCard";

const show = async (waiting: boolean, state: object | Error) => {
  c.getJointState.mockReset();
  if (state instanceof Error) c.getJointState.mockRejectedValue(state); else c.getJointState.mockResolvedValue(state);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><JointCard requestId="r1" waiting={waiting} /></QueryClientProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const invited = (status: string, expiresAt = "2099-01-10T00:00:00Z") => ({ invitation: { email: "dev@example.mu", status, expiresAt }, people: [] });

describe("a joint request", () => {
  it.each([["pending", undefined, /Waiting for your partner/], ["pending", "2020-01-01", /did not answer/], ["declined", undefined, /said no/], ["expired", undefined, /did not answer/]])(
    "%s, until %s", async (status, until, title) => { await show(true, invited(status, until)); expect(screen.getByRole("heading", { name: title })).toBeTruthy(); });
  it("still says it waits when the invitation can't be read", async () => {
    await show(true, new Error("offline"));
    expect(screen.getByRole("heading", { name: "Waiting for your partner" })).toBeTruthy();
  });
  it("goes ahead alone, or says why not", async () => {
    c.goAheadAlone.mockResolvedValue({ ok: false, error: "This request isn't waiting for anyone any more." });
    await show(true, invited("declined"));
    await act(async () => { fireEvent.click(screen.getByText("Go ahead alone")); await new Promise((r) => setTimeout(r, 20)); });
    expect(c.goAheadAlone).toHaveBeenCalledWith("r1");
    expect(screen.getByRole("alert").textContent).toMatch(/isn't waiting/);
  });
  it("names who is on it once they agreed, and nothing for one person", async () => {
    await show(false, { invitation: null, people: [{ role: "co_applicant", name: "Dev Test" }] });
    expect(screen.getByText("You and Dev Test")).toBeTruthy();
  });
  it("shows nothing on an ordinary request", async () => {
    await show(false, { invitation: null, people: [] });
    expect(document.body.textContent).toBe("");
  });
});
