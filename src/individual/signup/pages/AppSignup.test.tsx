import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";

const state = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
const auth = vi.hoisted(() => ({ sendSignupCode: vi.fn(), verifyPhoneCode: vi.fn(), saveSignupDetails: vi.fn(), finishSignup: vi.fn() }));
vi.mock("@/features/auth/context/AuthContext", () => ({ useAuth: () => ({ user: state.user, role: state.user ? "client" : null, isLoading: false }) }));
vi.mock("@/shared/lib/auth", async (o) => ({ ...(await o<object>()), ...auth }));
vi.mock("@/shared/lib/kycScan", () => ({ scanIdDocument: vi.fn() }));
vi.mock("@/shared/settings/passwordMin", async (o) => ({ ...(await o<object>()), usePasswordMin: () => 10 }));
vi.mock("../components/ScanIdScreen", () => ({ ScanIdScreen: ({ onManual }: { onManual: () => void }) => <button onClick={onManual}>Type my details</button> }));
import AppSignup from "./AppSignup";
import { ClientOnlyRoute } from "@/app/ProtectedRoute";

const start = (path = "/register/individual") => render(<RouterProvider router={createMemoryRouter([
  { path: "/register/individual", element: <AppSignup /> },
  { path: "/dashboard", element: <ClientOnlyRoute><p>home</p></ClientOnlyRoute> },
], { initialEntries: [path] })} />);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const details = async () => {
  fireEvent.click(await screen.findByText("Type my details"));
  await screen.findByLabelText("First name");
  type("First name", "Anne"); type("Last name", "Doe"); type("Date of birth", "1990-01-01");
  fireEvent.click(screen.getByText("Continue"));
};

beforeEach(() => { state.user = null; Object.values(auth).forEach((f) => f.mockReset().mockResolvedValue({ ok: true })); });

describe("sign-up by mobile", () => {
  it("saves who they are only after the code, and shows the terms before the account exists", async () => {
    auth.verifyPhoneCode.mockResolvedValue({ ok: true, existing: false });
    auth.saveSignupDetails.mockImplementation(async () => { state.user = { phone: "23057123456", user_metadata: { signup_details_saved: true } }; return { ok: true }; });
    start();
    await details();
    fireEvent.change(await screen.findByLabelText("Mobile"), { target: { value: "57123456" } });
    fireEvent.click(screen.getByText("Text me a code"));
    const code = await screen.findByLabelText("Code");
    expect(auth.sendSignupCode).toHaveBeenCalledWith("+23057123456", "sms");
    expect(auth.saveSignupDetails).not.toHaveBeenCalled();
    fireEvent.change(code, { target: { value: "123456" } });
    expect(await screen.findByText("Terms of Use")).toBeTruthy();
    expect(auth.saveSignupDetails).toHaveBeenCalledWith(expect.objectContaining({ firstName: "Anne", lastName: "Doe", dateOfBirth: "1990-01-01", country: "MU" }));
    expect(auth.finishSignup).not.toHaveBeenCalled();
  });

  it("closing the app after the code does not open the account: it comes back to sign-up", async () => {
    state.user = { phone: "23057123456", user_metadata: { signup_details_saved: true } };
    start("/dashboard");
    expect(await screen.findByText("Secure your account")).toBeTruthy();
    expect(screen.queryByText("home")).toBeNull();
  });

  it("a proved number without details is asked for them, and needs no second code", async () => {
    state.user = { phone: "23057123456", user_metadata: {} };
    auth.saveSignupDetails.mockResolvedValueOnce({ ok: false, message: "We couldn't save your details. Please try again." });
    start("/dashboard");
    await details();
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't save");
    fireEvent.click(screen.getByText("Continue"));
    await waitFor(() => expect(auth.saveSignupDetails).toHaveBeenCalledTimes(2));
    expect(auth.sendSignupCode).not.toHaveBeenCalled();
  });

  it("finished accounts, including older email ones, go home", async () => {
    state.user = { email: "a@b.test", email_confirmed_at: "2026-01-01", user_metadata: {} };
    start();
    expect(await screen.findByText("home")).toBeTruthy();
  });
});
