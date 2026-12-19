import { supabase } from "./supabase";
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
   1. startPhoneSignup: texts (or WhatsApps) a code to the number and,
      for a new number, creates the account with the details from the
      ID scan (applied only when the account is created).
   2. verifyPhoneCode: proves the number; signs in.
   3. finishSignup: sets the password and the optional email.
   A number whose account is already finished comes back "existing":
   the caller signs out and sends the person to sign in instead, so
   a code alone never opens a finished account.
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

export async function startPhoneSignup(phone: string, channel: CodeChannel, d: SignupDetails): Promise<{ ok: true } | Fail> {
  const fullName = [d.firstName, d.lastName].filter(Boolean).join(" ").trim();
  const { error } = await withNetworkRetry(() =>
    supabase.auth.signInWithOtp({
      phone,
      options: {
        channel,
        shouldCreateUser: true,
        data: {
          full_name: fullName,
          first_name: d.firstName,
          last_name: d.lastName,
          phone,
          role: "client",
          user_type: "individual",
          country: d.country,
          date_of_birth: d.dateOfBirth || "",
          gender: d.gender || "",
          kyc_scan_token: d.kycScanToken || "",
          kyc_document_number: d.kycDocumentNumber || "",
          kyc_document_type: d.kycDocumentType || "",
          terms_version: TERMS.version,
          privacy_version: PRIVACY.version,
          terms_accepted_at: new Date().toISOString(),
        },
      },
    })
  );
  return error ? { ok: false, message: codeError(error) } : { ok: true };
}

export async function resendPhoneCode(phone: string, channel: CodeChannel): Promise<{ ok: true } | Fail> {
  const { error } = await withNetworkRetry(() =>
    supabase.auth.signInWithOtp({ phone, options: { channel, shouldCreateUser: false } })
  );
  return error ? { ok: false, message: codeError(error) } : { ok: true };
}

export async function verifyPhoneCode(phone: string, code: string): Promise<{ ok: true; existing: boolean } | Fail> {
  const { data, error } = await withNetworkRetry(() => supabase.auth.verifyOtp({ phone, token: code, type: "sms" }));
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("expired") || msg.includes("invalid") || msg.includes("token")) {
      return { ok: false, message: "That code is wrong or has expired. Check it, or send a new one." };
    }
    return { ok: false, message: codeError(error) };
  }
  if (!data.user || !data.session) return { ok: false, message: "Verification did not sign you in. Please try again." };
  if (data.user.user_metadata?.signup_completed === true) {
    // A finished account: the code proved the number, not the password.
    await supabase.auth.signOut();
    return { ok: true, existing: true };
  }
  return { ok: true, existing: false };
}

export async function finishSignup(password: string, email?: string): Promise<{ ok: true } | Fail> {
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