import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { OtpStatus } from "../api/otp";

const sendOtp = vi.fn();
let status: OtpStatus;

vi.mock("../api/otp", () => ({ sendOtp: (...a: unknown[]) => sendOtp(...a), verifyOtp: vi.fn() }));
vi.mock("../hooks/useOtpStatus", () => ({
  useOtpStatus: () => ({ data: status, isLoading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("@/features/auth/context/AuthContext", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));

import VerifySignIn from "./VerifySignIn";

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><VerifySignIn /></MemoryRouter>
    </QueryClientProvider>,
  );
}

const option = (channel: "email" | "sms" | "whatsapp", available = true) => ({
  channel, available, destination: available ? "k***@f***.net" : null, reason: available ? null : ("not_configured" as const),
});

describe("VerifySignIn: the borrower chooses the channel every time", () => {
  beforeEach(() => {
    sendOtp.mockReset();
    sendOtp.mockResolvedValue({ ok: true, data: { challengeId: "c", channel: "sms", destination: "+230 ***", expiresIn: 300, resendIn: 30 } });
    status = { enforced: true, verified: false, codeLength: 6, channels: [option("email"), option("sms"), option("whatsapp")] };
  });

  it("sends nothing until a channel is chosen and the button tapped", async () => {
    show();
    expect(screen.getByRole("radiogroup")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(sendOtp).not.toHaveBeenCalled();
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
  });

  it("sends to the channel the borrower picked", async () => {
    show();
    fireEvent.click(screen.getByRole("radio", { name: /SMS/ }));
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(() => expect(sendOtp).toHaveBeenCalledWith("sms"));
  });

  it("with one working option, selects it but still waits for the tap", async () => {
    status = { ...status, channels: [option("email"), option("sms", false), option("whatsapp", false)] };
    show();
    await new Promise((r) => setTimeout(r, 20));
    expect(sendOtp).not.toHaveBeenCalled();
  });
});
