import { isAuthRetryableFetchError } from "@supabase/auth-js";
import { supabase } from "./supabase";
import { audit } from "./audit";
import { provingIdentity } from "./identityProof";
import { PRIVACY, TERMS } from "../../features/legal/content";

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

export type SignUpResult =
  | { ok: true; userId: string; needsEmailConfirmation: boolean }
  | { ok: false; error: AuthError };

export type SignInResult =
  | { ok: true; userId: string }
  | { ok: false; error: AuthError };

/* ============================================================
   INDIVIDUAL SIGN UP
   ============================================================ */

export type SignUpIndividualInput = {
  email: string;
  password: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  phone?: string;
  title?: string;
  country: string;
  /** Where the account is: fixes its currency for good (clients.home_market). */
  homeMarket: string;
  /** Optional — captured via the signup-time "Scan NIC" flow. */
  dateOfBirth?: string; // YYYY-MM-DD
  gender?: "M" | "F";
  /** From the signup NIC scan: lets the KYC step reuse the photo and number. */
  kycScanToken?: string;
  kycDocumentNumber?: string;
  kycDocumentType?: "national_id" | "passport";
};

export async function signUpIndividual(input: SignUpIndividualInput): Promise<SignUpResult> {
  const { email, password, firstName, middleName, lastName, phone, title, country, homeMarket, dateOfBirth, gender,
          kycScanToken, kycDocumentNumber, kycDocumentType } = input;
  const fullName = [firstName, middleName, lastName].filter(Boolean).join(" ").trim();

  const { data, error } = await checked(() =>
    supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          first_name: firstName,
          middle_name: middleName || "",
          last_name: lastName,
          phone: phone || "",
          title: title || "",
          role: "client",
          user_type: "individual",
          country,
          home_market: homeMarket,
          date_of_birth: dateOfBirth || "",
          gender: gender || "",
          kyc_scan_token: kycScanToken || "",
          kyc_document_number: kycDocumentNumber || "",
          kyc_document_type: kycDocumentType || "",
          // The versions the user agreed to at signup ("By creating an account you agree…").
          terms_version: TERMS.version,
          privacy_version: PRIVACY.version,
          terms_accepted_at: new Date().toISOString(),
        },
      },
    })
  );

  if (error) return { ok: false, error: mapAuthError(error) };
  if (!data.user) return { ok: false, error: { code: "unknown", message: "Sign up did not return a user." } };

  void audit.login();
  return { ok: true, userId: data.user.id, needsEmailConfirmation: !data.session };
}

/* ============================================================
   SIGNUP CODE (in-app email confirmation)
   ------------------------------------------------------------
   The app confirms the email with the code from the signup email
   instead of the link, so the user never leaves the app. Needs the
   Supabase "Confirm signup" template to include {{ .Token }}
   (keep the link too: the web signup still uses it).
   ============================================================ */

export type VerifyCodeResult =
  | { ok: true; userId: string }
  | { ok: false; error: { code: "invalid_code" | "network" | "unknown"; message: string } };

export async function verifySignupCode(email: string, code: string): Promise<VerifyCodeResult> {
  const { data, error } = await checked(() =>
    supabase.auth.verifyOtp({ email, token: code, type: "signup" })
  );
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("expired") || msg.includes("invalid") || msg.includes("token")) {
      return { ok: false, error: { code: "invalid_code", message: "That code is wrong or has expired. Check it, or send a new one." } };
    }
    if (unreachable(error)) return { ok: false, error: { code: "network", message: NO_CONNECTION } };
    return { ok: false, error: { code: "unknown", message: error.message || "Something went wrong. Please try again." } };
  }
  if (!data.user || !data.session) {
    return { ok: false, error: { code: "unknown", message: "Verification did not sign you in. Please try again." } };
  }
  void audit.login();
  return { ok: true, userId: data.user.id };
}

export async function resendSignupCode(email: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await withNetworkRetry(() => supabase.auth.resend({ type: "signup", email }));
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("rate") || msg.includes("seconds") || error.status === 429) {
      return { ok: false, message: "Please wait a minute before asking for another code." };
    }
    return { ok: false, message: error.message || "Couldn't send a new code. Please try again." };
  }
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

/**
 * For the calls that prove who someone is: a session that starts during one opens the app's lock.
 * A phone that can't save the session throws; that becomes an answer the screen can show.
 */
async function checked<T extends { data: unknown; error: { message?: string; status?: number } | null }>(fn: () => Promise<T>): Promise<T> {
  try {
    return await provingIdentity(() => withNetworkRetry(fn));
  } catch {
    return { data: { user: null, session: null }, error: { message: "This device couldn't save your sign-in. Restart it and try again." } } as T;
  }
}

export async function signIn(
  email: string,
  password: string,
  rememberMe: boolean = false
): Promise<SignInResult> {
  // Store email for remember me
  if (rememberMe) {
    localStorage.setItem("ficium_remembered_email", email);
  } else {
    localStorage.removeItem("ficium_remembered_email");
  }

  const { data, error } = await checked(() =>
    supabase.auth.signInWithPassword({ email, password })
  );

  if (error) {
    void audit.loginFailed(error.message);
    return { ok: false, error: mapAuthError(error) };
  }

  if (!data.user) {
    return { ok: false, error: { code: "unknown", message: "Sign in did not return a user." } };
  }

  void audit.login();
  return { ok: true, userId: data.user.id };
}

/* ============================================================
   ERROR MAPPING
   ============================================================ */

const NO_CONNECTION = "Network error. Check your connection and try again.";

/** The sign-in service couldn't be reached, or took too long to answer. */
const unreachable = (err: { message?: string }): boolean =>
  isAuthRetryableFetchError(err) || /network|fetch/i.test(err.message ?? "");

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
    return { code: "invalid_credentials", message: "Incorrect email or password. Please try again." };
  }
  if (unreachable(err)) return { code: "network", message: NO_CONNECTION };
  return { code: "unknown", message: err.message || "Something went wrong. Please try again." };
}
