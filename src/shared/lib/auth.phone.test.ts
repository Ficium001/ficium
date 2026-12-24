import { describe, it, expect, vi, beforeEach } from "vitest";

const main = vi.hoisted(() => ({ signInWithOtp: vi.fn(), verifyOtp: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(), signInWithPassword: vi.fn(), rpc: vi.fn() }));
const temp = vi.hoisted(() => ({ verifyOtp: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() }));
vi.mock("./supabase", () => ({ supabase: { auth: main, rpc: main.rpc }, createEphemeralClient: () => ({ auth: temp }) }));
vi.mock("./audit", () => ({ audit: { login: vi.fn(), loginFailed: vi.fn(), passwordResetCompleted: vi.fn() } }));
import { finishSignup, saveSignupDetails, sendResetCode, sendSignupCode, signupUnfinished, startPasswordReset, verifyPhoneCode } from "./auth";

const PHONE = "+23057123456";
const ok = { data: {}, error: null };
const finished = { data: { user: { phone: "23057123456", user_metadata: { signup_completed: true } }, session: {} }, error: null };
const unfinished = { data: { user: { phone: "23057123456", user_metadata: {} }, session: {} }, error: null };

beforeEach(() => {
  Object.values(main).forEach((f) => f.mockReset().mockResolvedValue(ok));
  Object.values(temp).forEach((f) => f.mockReset().mockResolvedValue(ok));
});

describe("sign-up by mobile", () => {
  it("sends no personal details with the code", async () => {
    await sendSignupCode(PHONE, "sms");
    expect(main.signInWithOtp).toHaveBeenCalledWith({ phone: PHONE, options: { channel: "sms", shouldCreateUser: true } });
  });

  it("saves the details after the code, clearing an earlier person's scan", async () => {
    main.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    expect(await saveSignupDetails({ firstName: "Anne", lastName: "Doe", dateOfBirth: "1990-01-01", country: "MU" })).toEqual({ ok: true });
    expect(main.rpc).toHaveBeenCalledWith("save_signup_details", { p_first_name: "Anne", p_last_name: "Doe", p_date_of_birth: "1990-01-01", p_gender: null, p_country: "MU" });
    expect(main.updateUser.mock.calls[0][0].data).toMatchObject({ kyc_scan_token: "", kyc_document_number: "", signup_details_saved: true });
  });

  it("explains a refusal and does not mark the details as saved", async () => {
    main.rpc.mockResolvedValue({ data: { ok: false, error: "under_age" }, error: null });
    const r = await saveSignupDetails({ firstName: "A", lastName: "B", dateOfBirth: "2020-01-01", country: "MU" });
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("18") });
    expect(main.updateUser).not.toHaveBeenCalled();
  });

  it("records the agreement before the account is finished, or does not finish it", async () => {
    main.rpc.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    expect((await finishSignup("long password")).ok).toBe(false);
    expect(main.updateUser).not.toHaveBeenCalled();
    expect((await finishSignup("long password")).ok).toBe(true);
    expect(main.rpc).toHaveBeenLastCalledWith("accept_terms", { p_terms_version: "1.0", p_privacy_version: "1.0" });
    expect(main.rpc.mock.invocationCallOrder[1]).toBeLessThan(main.updateUser.mock.invocationCallOrder[0]);
  });

  it("signs a finished account straight out again", async () => {
    main.verifyOtp.mockResolvedValue(finished);
    expect(await verifyPhoneCode(PHONE, "123456")).toEqual({ ok: true, existing: true });
    expect(main.signOut).toHaveBeenCalled();
  });

  it("knows an unfinished account; accounts made by email are finished", () => {
    expect(signupUnfinished({ phone: "23057123456", user_metadata: {} })).toBe(true);
    expect(signupUnfinished({ phone: "23057123456", user_metadata: { signup_completed: true } })).toBe(false);
    expect(signupUnfinished({ phone: "", email_confirmed_at: "2026-01-01" })).toBe(false);
  });
});

describe("forgotten password by mobile", () => {
  it("gives the same answer for a number without an account, and never creates one", async () => {
    main.signInWithOtp.mockResolvedValue({ data: {}, error: { code: "otp_disabled", message: "Signups not allowed for otp", status: 422 } });
    expect(await sendResetCode(PHONE)).toEqual({ ok: true });
    expect(main.signInWithOtp.mock.calls[0][0].options.shouldCreateUser).toBe(false);
  });

  it("checks the code away from the app's session, signs every device out, then signs in with the new password", async () => {
    temp.verifyOtp.mockResolvedValue(finished);
    main.signInWithPassword.mockResolvedValue({ data: { user: { id: "u" } }, error: null });
    expect(await startPasswordReset(PHONE).submit("123456", "new password")).toEqual({ ok: true });
    expect(main.verifyOtp).not.toHaveBeenCalled();
    expect(temp.updateUser).toHaveBeenCalledWith({ password: "new password" });
    expect(temp.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(main.signInWithPassword).toHaveBeenCalledWith({ phone: PHONE, password: "new password" });
  });

  it("does not ask for a new code when only the password was refused", async () => {
    temp.verifyOtp.mockResolvedValue(finished);
    temp.updateUser.mockResolvedValueOnce({ data: {}, error: { message: "New password should be different from the old password.", status: 422 } });
    main.signInWithPassword.mockResolvedValue({ data: { user: { id: "u" } }, error: null });
    const reset = startPasswordReset(PHONE);
    expect(await reset.submit("123456", "old password")).toMatchObject({ ok: false, codeUsed: true, message: expect.stringContaining("different") });
    expect((await reset.submit("123456", "new password")).ok).toBe(true);
    expect(temp.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it("cannot finish a sign-up that never agreed to the terms", async () => {
    temp.verifyOtp.mockResolvedValue(unfinished);
    expect(await startPasswordReset(PHONE).submit("123456", "new password")).toMatchObject({ ok: false, message: expect.stringContaining("finished signing up") });
    expect(temp.updateUser).not.toHaveBeenCalled();
    expect(main.signInWithPassword).not.toHaveBeenCalled();
  });

  it("changes nothing on a wrong code", async () => {
    temp.verifyOtp.mockResolvedValue({ data: {}, error: { message: "Token has expired or is invalid", status: 403 } });
    expect(await startPasswordReset(PHONE).submit("000000", "new password")).toMatchObject({ ok: false, message: expect.stringContaining("wrong or has expired") });
    expect(temp.updateUser).not.toHaveBeenCalled();
  });
});
