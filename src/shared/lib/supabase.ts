// =============================================================
// Ficium — Supabase client (single source of truth)
//
// ONE active GoTrueClient — owned by `supabase` (public schema).
// Schema-scoped clients (institutionDb, adminDb) are created with
// a no-op in-memory storage so their GoTrueClient never touches
// localStorage and never collides with the primary session key.
// Auth tokens are injected per-request via a fetch interceptor
// that reads the live session from the primary client.
// =============================================================
import { createClient } from "@supabase/supabase-js";
import type { User as AuthUser } from "@supabase/supabase-js";
import { isNativeApp } from "@/shared/platform/runtime";
import { secureAuthStorage } from "@/shared/platform/secureStorage";
import { config } from "@/shared/platform/config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = ReturnType<typeof createClient<any, any, any>>;

const URL = config.supabaseUrl;
const KEY = config.supabasePublishableKey;

if (!URL || !KEY) {
  const msg = "Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY";
  if (import.meta.env.DEV) throw new Error(msg);
  else console.error(msg);
}

const url = URL ?? "";
const key = KEY ?? "";

/** Primary client — public schema. Owns the ONE real GoTrueClient / auth session. */
export const supabase: AnyClient = createClient(url, key, {
  auth: {
    persistSession:     true,
    autoRefreshToken:   true,
    // Native: links arrive via the OS, not the WebView URL; shared/platform/deepLinks consumes them.
    detectSessionInUrl: !isNativeApp(),
    storageKey:         "ficium-auth",
    // Native: Keychain / Keystore. Web: Supabase's default (localStorage).
    ...(isNativeApp() ? { storage: secureAuthStorage } : {}),
  },
});

/** A sign-in that is never stored and never touches the app's own session (forgotten password). */
export function createEphemeralClient(): AnyClient {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "ficium-ephemeral" },
  });
}

/**
 * Locally-cached equivalent of `supabase.auth.getUser()`.
 *
 * `getUser()` issues a `GET /auth/v1/user` network round-trip on every call to
 * re-validate the JWT against the auth server. Our data-fetch paths call it
 * purely to obtain `user.id` for a query that RLS already scopes server-side,
 * so that round-trip buys nothing: a forged or expired token cannot widen
 * access, because Postgres rejects it regardless of what this returns.
 *
 * This reads the session already held in memory/localStorage (zero network).
 * `autoRefreshToken` keeps it current. Return shape intentionally mirrors
 * `getUser()` so call sites are a drop-in swap.
 *
 * Prefer `supabase.auth.getUser()` ONLY where server-verified identity is
 * genuinely required (a privileged action not guarded by RLS).
 */
export async function getCachedUser(): Promise<{
  data: { user: AuthUser | null };
  error: null;
}> {
  const { data } = await supabase.auth.getSession();
  return { data: { user: data.session?.user ?? null }, error: null };
}

// NOTE: no eagerly-instantiated schema clients here by design.
//
// `institutionDb` / `adminDb` used to be constructed at module load, so every
// page view — including anonymous landings on the marketing splash — built two
// extra Supabase clients and two extra GoTrueClients (each doing storage setup
// and timer registration) before first paint. The borrower app references
// neither schema, so that work was pure waste.
//
// Any caller that genuinely needs a non-public schema should call `db("institution")`
// / `db("admin")` at the point of use — `db()` caches, so there is still exactly
// one client per schema.
