/**
 * Signing in, and nothing else. There is no database client in this app: screens read and change
 * data through our API (shared/lib/api). eslint refuses any other import from @supabase.
 */
import { AuthClient, type Session, type User } from "@supabase/auth-js";
import { isNativeApp } from "@/shared/platform/runtime";
import { secureAuthStorage } from "@/shared/platform/secureStorage";
import { config, site } from "@/shared/platform/config";

const url = config.supabaseUrl;
const key = config.supabasePublishableKey;

if (!url || !key) {
  const msg = "Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY";
  if (import.meta.env.DEV) throw new Error(msg);
  else console.error(msg);
}

/** Where the session is saved: Keychain / Keystore in the app, localStorage on the web. */
// One per country site: a session is never sent to another country's server.
const STORAGE_KEY = site ? `ficium-auth.${site.country}` : "ficium-auth";
/** Without a limit, a connection that is up but carries nothing keeps the app waiting for minutes. */
const TIMEOUT_MS = 15_000;

export const supabase = {
  auth: new AuthClient({
    url: `${url ?? ""}/auth/v1`,
    headers: { apikey: key ?? "", Authorization: `Bearer ${key ?? ""}` },
    storageKey: STORAGE_KEY,
    fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
    // Native: links arrive via the OS, not the WebView URL; shared/platform/deepLinks consumes them.
    detectSessionInUrl: !isNativeApp(),
    // Native: Keychain / Keystore. Web: localStorage.
    ...(isNativeApp() ? { storage: secureAuthStorage } : {}),
  }),
};

/**
 * Who is signed in, from the session this device holds: no network. Our server checks the session
 * itself on every call, so this only decides what to show or ask for.
 */
export async function getCachedUser(): Promise<User | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

/**
 * The session saved on this device, as it is: its access token may have run out. Asks no server, unlike
 * getSession(), which first renews it. Null when nobody is signed in or the phone's storage can't be read.
 */
export async function savedSession(): Promise<Session | null> {
  try {
    const raw = isNativeApp() ? await secureAuthStorage.getItem(STORAGE_KEY) : window.localStorage.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<Session> | null) : null;
    return saved?.access_token && saved.refresh_token && saved.user ? (saved as Session) : null;
  } catch {
    return null;
  }
}

/** Forgets the session saved on this device. Needs no network. */
export async function forgetSession(): Promise<void> {
  try {
    if (isNativeApp()) await secureAuthStorage.removeItem(STORAGE_KEY);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage that can't be reached can't be read from either */
  }
}
