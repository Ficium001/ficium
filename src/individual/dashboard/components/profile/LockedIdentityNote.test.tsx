import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/supabase", () => ({ supabase: { rpc }, getCachedUser: vi.fn() }));
import { LockedIdentityNote } from "./ProfileComponents";

const show = (inReview = false) => {
  const onReopened = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><LockedIdentityNote inReview={inReview} onReopened={onReopened} /></QueryClientProvider>);
  return onReopened;
};

describe("LockedIdentityNote", () => {
  beforeEach(() => rpc.mockReset());

  it("says what changing costs before anything happens, then unlocks", async () => {
    rpc.mockResolvedValue({ data: { ok: true }, error: null });
    const onReopened = show();
    fireEvent.click(screen.getByText("Change my details"));
    expect(screen.getByText(/no longer be verified/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Change details"));
    await waitFor(() => expect(onReopened).toHaveBeenCalled());
    expect(rpc).toHaveBeenCalledWith("reopen_identity");
  });

  it("explains a refusal and stays locked", async () => {
    rpc.mockResolvedValue({ data: { ok: false, error: "request_live" }, error: null });
    const onReopened = show();
    fireEvent.click(screen.getByText("Change my details"));
    fireEvent.click(screen.getByText("Change details"));
    expect((await screen.findByRole("alert")).textContent).toContain("open request");
    expect(onReopened).not.toHaveBeenCalled();
  });

  it("offers no change during review", () => {
    show(true);
    expect(screen.queryByText("Change my details")).toBeNull();
  });
});
