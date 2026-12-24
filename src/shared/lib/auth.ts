import { createEphemeralClient, supabase } from "./supabase";
import { audit } from "./audit";
import { PRIVACY, TERMS } from "../../features/legal/content";
import { MAURITIUS, toE164 } from "../config/countries";

/* ============================================================
   TYPES
   ============================================================ */

type AuthError = {
  code:
    | "email_already_registered"
    | "weak_password"
    | "invalid_email"
    | "invalid_credentials"
    | "network"
    | "unknown";
  message: string;
};

export type SignInResult =
  | { ok: true; userId: string }
  | { ok: false; error: AuthError };

/* ============================================================
   INDIVIDUAL SIGN UP — by mobile number
   ------------------------------------------------------------
   1. sendSignupCode: texts (or WhatsApps) a code. No personal details go
      with it: the number is not proved yet.
   2. verifyPhoneCode: proves the number; signs in.
   3. saveSignupDetails: the person who proved the number says who they are.
   4. finishSignup: records the agreement to the terms, then sets the
      password and the optional email.
   A number whose account is already finished comes back "existing":
   the caller signs out and sends the person to sign in instead.
   Needs Supabase Auth's Phone provider (Twilio) switched on.
   ============================================================ */

export type SignupDetails = {
  firstName: string;
  lastName: string;
  dateOfBirth?: string;           // YYYY-MM-DD
  gender?: "M" | "F";
  country: string;                // ISO 3166-1 alpha-2 of where they live
  kycScanToken?: string;          // lets the KYC step reuse the ID photo
  kycDocumentNumber?: string;
  kycDocumentType?: "national_id" | "passport";
};

export type CodeChannel = "sms" | "whatsapp";

type Fail = { ok: false; message: string };

function codeError(err: { message?: string; status?: number }): string {
  const msg = (err.message || "").toLowerCase();
  if (err.status === 429 || msg.includes("rate") || msg.includes("seconds")) return "Please wait a minute before asking for another code.";
  if (msg.includes("phone") && (msg.includes("disabled") || msg.includes("provider"))) return "Sign-up by mobile isn't switched on yet. Please try again later.";
  if (msg.includes("invalid") && msg.includes("phone")) return "That mobile number doesn't look right.";
  if (msg.includes("network") || msg.includes("fetch")) return "Network error. Check your connection and try again.";
  return err.message || "Couldn't send the code. Please try again.";
}

function wrongCode(err: { message?: string }): string | null {
  return /expired|invalid|token/i.test(err.message || "") ? "That code is wrong or has expired. Check it, or send a new one." : null;
}

export async function sendSignupCode(phone: string, channel: CodeChannel): Promise<{ ok: true } | Fail> {
  const { error } = await withNetworkRetry(() =>
    supabase.auth.signInWithOtp({ phone, options: { channel, shouldCreateUser: true } })
  );
  return error ? { ok: false, message: codeError(error) } : { ok: true };
}

type SignupUser = { phone?: string; email_confirmed_at?: string; user_metadata?: Record<string, unknown> };

/** Proved a mobile number but has not agreed to the terms and set a password yet. Accounts made by email are finished. */
export function signupUnfinished(user: SignupUser): boolean {
  return !!user.phone && !user.email_confirmed_at && user.user_metadata?.signup_completed !== true;
}

const DETAILS_ERROR: Record<string, string> = {
  under_age: "You must be 18 or older to use Ficium.",
  invalid: "Check your name and date of birth, then try again.",
  locked: "Your details are already being checked. Sign in to continue.",
};

/** Signed in by the code. Replaces anything an earlier, unfinished sign-up left behind. */
export async function saveSignupDetails(d: SignupDetails): Promise<{ ok: true } | Fail> {
  const { data, error } = await supabase.rpc("save_signup_details", {
    p_first_name: d.firstName, p_last_name: d.lastName, p_date_of_birth: d.dateOfBirth ?? null,
    p_gender: d.gender ?? null, p_country: d.country,
  });
  const saved = data as { ok: boolean; error?: string } | null;
  if (error || !saved?.ok) return { ok: false, message: DETAILS_ERROR[saved?.error ?? ""] ?? "We couldn't save your details. Please try again." };
  // For the ID check later (api/_kyc/signupId.ts). Empty values clear an earlier person's scan.
  const { error: failed } = await withNetworkRetry(() =>
    supabase.auth.updateUser({
      data: {
        role: "client", user_type: "individual", signup_details_saved: true,
        kyc_scan_token: d.kycScanToken || "", kyc_document_number: d.kycDocumentNumber || "", kyc_document_type: d.kycDocumentType || "",
      },
    })
  );
  return failed ? { ok: false, message: "We couldn't save your details. Please try again." } : { ok: true };
}

export async function verifyPhoneCode(phone: string, code: string): Promise<{ ok: true; existing: boolean } | Fail> {
  const { data, error } = await withNetworkRetry(() => supabase.auth.verifyOtp({ phone, token: code, type: "sms" }));
  if (error) return { ok: false, message: wrongCode(error) ?? codeError(error) };
  if (!data.user || !data.session) return { ok: false, message: "Verification did not sign you in. Please try again." };
  if (data.user.user_metadata?.signup_completed === true) {
    // A finished account: the code proved the number, not the password.
    await supabase.auth.signOut();
    return { ok: true, existing: true };
  }
  return { ok: true, existing: false };
}

export async function finishSignup(password: string, email?: string): Promise<{ ok: true } | Fail> {
  // They pressed "Create account" under the terms: recorded first, with the server's time.
  const { error: notRecorded } = await supabase.rpc("accept_terms", { p_terms_version: TERMS.version, p_privacy_version: PRIVACY.version });
  if (notRecorded) return { ok: false, message: "We couldn't create your account just now. Please try again." };
  const { error } = await withNetworkRetry(() =>
    supabase.auth.updateUser({
      password,
      ...(email ? { email } : {}),
      data: { signup_completed: true },
    })
  );
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("email") && (msg.includes("already") || msg.includes("registered"))) return { ok: false, message: "That email is already used by another account. Leave it empty or use another." };
    if (msg.includes("password")) return { ok: false, message: error.message };
    return { ok: false, message: codeError(error) };
  }
  await audit.login();
  return { ok: true };
}

/* ============================================================
   FORGOTTEN PASSWORD — by mobile number
   ------------------------------------------------------------
   The code is checked on a separate, in-memory client: this device is
   signed in only with the new password, never by the code alone.
   ============================================================ */

/** Same answer whether or not the number has an account, so nobody can test numbers. */
export async function sendResetCode(phone: string): Promise<{ ok: true } | Fail> {
  const { error } = await withNetworkRetry(() =>
    supabase.auth.signInWithOtp({ phone, options: { channel: "sms", shouldCreateUser: false } })
  );
  if (!error || error.code === "otp_disabled" || /signups not allowed/i.test(error.message)) return { ok: true };
  return { ok: false, message: codeError(error) };
}

export type PasswordReset = {
  submit: (code: string, password: string) => Promise<{ ok: true } | (Fail & { codeUsed?: boolean })>;
  /** Drops the session the code gave. Call when leaving the page. */
  dispose: () => void;
};

export function startPasswordReset(phone: string): PasswordReset {
  const client = createEphemeralClient();
  let proved = false;
  const drop = async (scope: "global" | "local") => { proved = false; await client.auth.signOut({ scope }).catch(() => undefined); };
  return {
    async submit(code, password) {
      if (!proved) {   // a code works once: a refused password must not need a new one
        const { data, error } = await withNetworkRetry(() => client.auth.verifyOtp({ phone, token: code, type: "sms" }));
        if (error) return { ok: false, message: wrongCode(error) ?? codeError(error) };
        if (!data.user || !data.session) return { ok: false, message: "Something went wrong. Please ask for a new code." };
        if (signupUnfinished(data.user)) {
          await drop("local");
          return { ok: false, codeUsed: true, message: "This number hasn't finished signing up. Create your account to continue." };
        }
        proved = true;
      }
      const { error } = await withNetworkRetry(() => client.auth.updateUser({ password }));
      if (error) return { ok: false, codeUsed: true, message: /password/i.test(error.message) ? error.message : "We couldn't change your password. Please try again." };
      await drop("global");   // signs every other device out too
      const signedIn = await signIn(phone, password);
      if (!signedIn.ok) return { ok: false, codeUsed: true, message: "Your password was changed. Please sign in with it." };
      await audit.passwordResetCompleted();
      return { ok: true };
    },
    dispose() { if (proved) void drop("local"); },
  };
}

/* ============================================================
   SIGN IN
   ============================================================ */

/** Retries a Supabase auth call up to `attempts` times with short backoff,
 *  but only for transient network/edge failures (fetch errors, 5xx/522
 *  gateway timeouts) — never retries genuine auth failures like wrong
 *  password, since retrying those wastes time and risks rate-limit lockout. */
async function withNetworkRetry<T extends { error: { message?: string; status?: number } | null }>(
  fn: () => Promise<T>,
  attempts = 3
): Promise<T> {
  let last: T;
  for (let i = 0; i < attempts; i++) {
    last = await fn();
    const err = last.error;
    const isTransient =
      !!err &&
      (/network|fetch|522|failed to fetch/i.test(err.message || "") ||
        (err.status !== undefined && err.status >= 500));
    if (!err || !isTransient) return last;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 500 * Math.pow(2, i))); // 500ms, 1s
  }
  return last!;
}

/** Sign-in accepts the mobile number (the sign-in ID) or, for older
 *  accounts and those who added one, the email address. */
export function credentialsFor(identifier: string): { email: string } | { phone: string } | null {
  const id = identifier.trim();
  if (id.includes("@")) return { email: id.toLowerCase() };
  const phone = toE164(MAURITIUS, id);
  return phone ? { phone } : null;
}

export async function signIn(
  identifier: string,
  password: string,
  rememberMe: boolean = false
): Promise<SignInResult> {
  if (rememberMe) {
    localStorage.setItem("ficium_remembered_email", identifier);
  } else {
    localStorage.removeItem("ficium_remembered_email");
  }

  const creds = credentialsFor(identifier);
  if (!creds) return { ok: false, error: { code: "invalid_credentials", message: "Enter your mobile number (8 digits) or email address." } };

  const { data, error } = await withNetworkRetry(() =>
    supabase.auth.signInWithPassword({ ...creds, password })
  );

  if (error) {
    await audit.loginFailed(error.message);
    return { ok: false, error: mapAuthError(error) };
  }

  if (!data.user) {
    return { ok: false, error: { code: "unknown", message: "Sign in did not return a user." } };
  }

  await audit.login();
  return { ok: true, userId: data.user.id };
}

/* ============================================================
   SIGN OUT
   ============================================================ */

/* ============================================================
   CURRENT USER
   ============================================================ */

/* ============================================================
   ERROR MAPPING
   ============================================================ */

function mapAuthError(err: { message?: string; code?: string; status?: number }): AuthError {
  const msg = (err.message || "").toLowerCase();
  if (msg.includes("already registered") || msg.includes("user already")) {
    return { code: "email_already_registered", message: "An account with this email already exists." };
  }
  if (msg.includes("password") && (msg.includes("weak") || msg.includes("short"))) {
    return { code: "weak_password", message: "Password is too weak. Use at least 8 characters." };
  }
  if (msg.includes("email") && msg.includes("invalid")) {
    return { code: "invalid_email", message: "That doesn't look like a valid email address." };
  }
  if (msg.includes("invalid login credentials") || msg.includes("invalid_credentials")) {
    return { code: "invalid_credentials", message: "Incorrect mobile number, email or password. Please try again." };
  }
  if (msg.includes("network") || msg.includes("fetch")) {
    return { code: "network", message: "Network error. Check your connection and try again." };
  }
  return { code: "unknown", message: err.message || "Something went wrong. Please try again." };
}