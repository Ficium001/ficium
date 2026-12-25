/**
 * Signing in, and nothing else. There is no database client in this app: screens read and change
 * data through our API (shared/lib/api). eslint refuses any other import from @supabase.
 */
import { AuthClient, type User } from "@supabase/auth-js";
import { isNativeApp } from "@/shared/platform/runtime";
import { secureAuthStorage } from "@/shared/platform/secureStorage";
import { config } from "@/shared/platform/config";

const url = config.supabaseUrl;
const key = config.supabasePublishableKey;

if (!url || !key) {
  const msg = "Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY";
  if (import.meta.env.DEV) throw new Error(msg);
  else console.error(msg);
}

export const supabase = {
  auth: new AuthClient({
    url: `${url ?? ""}/auth/v1`,
    headers: { apikey: key ?? "", Authorization: `Bearer ${key ?? ""}` },
    storageKey: "ficium-auth",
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
