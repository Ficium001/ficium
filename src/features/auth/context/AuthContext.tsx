import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode }     from "react";
import { isAuthRetryableFetchError, type Session, type User } from "@supabase/auth-js";
import { api }                from "../../../shared/lib/api";
import { isProvingIdentity }  from "../../../shared/lib/identityProof";
import { forgetSession, savedSession, supabase } from "../../../shared/lib/supabase";
import { isNativeApp }        from "../../../shared/platform/runtime";
import { goHome }             from "../../../shared/settings/home";
import { queryClient }        from "../../../core/query-client";
import { getProfileSummary }  from "../../../individual/dashboard/api/profile";
import { getMyRequests }      from "../../../individual/requests/api/requests";

type UserRole = "client" | "bank" | "admin";

type AuthContextValue = {
  user:      User | null;
  session:   Session | null;
  role:      UserRole | null;
  isLoading: boolean;
  /** They entered a password or a code, or opened a link from their email, since the app started. */
  proven:    boolean;
  signOut:   () => Promise<void>;
};

/** How long signing out waits for the server before it goes ahead on this device alone. */
const SIGN_OUT_WAIT_MS = 4_000;

/** Who is signed in when the app opens. */
async function sessionAtStart(): Promise<Session | null> {
  // The phone app shows its lock at once, and offline there is nobody to ask. Renewing a session that ran out
  // goes on meanwhile: on a bad line it can take half a minute.
  if (isNativeApp() || !navigator.onLine) {
    const saved = await savedSession();
    if (saved) return saved;
  }
  const { data, error } = await supabase.auth.getSession();
  // Couldn't be renewed for want of a connection: still signed in on this device.
  return data.session ?? (error && isAuthRetryableFetchError(error) ? await savedSession() : null);
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * Warm the React-Query cache with the data the dashboard needs immediately.
 * Fires in the background as soon as we know the user is logged in — before
 * the router has even rendered the dashboard route — so name, greeting and
 * request count appear instantly instead of after a loading spinner.
 */
function prefetchDashboardData(): void {
  void queryClient.prefetchQuery({
    queryKey:  ["profile"],
    queryFn:   getProfileSummary,
    staleTime: 10 * 60 * 1000,
  });
  void queryClient.prefetchQuery({
    queryKey:  ["requests", "mine"],
    queryFn:   getMyRequests,
    staleTime: 60 * 1000,
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session,   setSession]   = useState<Session | null>(null);
  // Optimistically default to 'client' so nav renders immediately while the
  // role is read in the background. Corrected once it is known.
  const [role,      setRole]      = useState<UserRole | null>(null);
  // isLoading is only true until we know whether a session exists.
  // Reading the role happens in the background and does NOT block rendering.
  const [isLoading, setIsLoading] = useState(true);
  const [proven,    setProven]    = useState(false);
  const cachedUserId = useRef<string | null>(null);
  // getSession() and the INITIAL_SESSION / TOKEN_REFRESHED events all report
  // the same user: resolve the role once per user, not once per event.
  const roleUserId = useRef<string | null>(null);

  function resetCacheForUser(nextUserId: string | null): void {
    if (cachedUserId.current !== nextUserId) {
      queryClient.clear();
      cachedUserId.current = nextUserId;
    }
  }

  // Resolves role in the background — never blocks the loading gate.
  function resolveRole(userId: string): void {
    if (roleUserId.current === userId) return;
    roleUserId.current = userId;
    void api.get<{ role: UserRole | null; home?: unknown }>("/role").then(({ data }) => {
      if (roleUserId.current !== userId) return; // signed out or switched user meanwhile
      if (!data?.role) {
        roleUserId.current = null; // let the next auth event retry
        // Keep the optimistic 'client' default: never sign out over a failed call.
        return;
      }
      setRole(data.role);
      goHome(data.home);
      if (data.role === "client") prefetchDashboardData();
    });
  }

  const show = useCallback((next: Session | null): void => {
    resetCacheForUser(next?.user?.id ?? null);
    setSession(next);
    if (next?.user) {
      if (roleUserId.current !== next.user.id) setRole("client"); // optimistic default so nav renders immediately
      resolveRole(next.user.id);
    } else {
      roleUserId.current = null;
      setRole(null);
      setProven(false);
    }
  }, []);

  useEffect(() => {
    let heard = false; // an event since the start is newer than what sessionAtStart() finds

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      // sessionAtStart() covers the start. This event says "nobody" whenever the session can't be renewed.
      if (event === "INITIAL_SESSION") return;
      heard = true;
      if (event === "SIGNED_IN" && isProvingIdentity()) setProven(true);
      show(next);
      setIsLoading(false);
    });

    // Storage that can't be read counts as signed out: a password gets them back in, a blank screen never does.
    void sessionAtStart().catch(() => null).then((found) => {
      if (!heard) show(found);
      setIsLoading(false); // the role is still being read
    });

    return () => subscription.unsubscribe();
  }, [show]);

  /** Signs out this device even when the server can't be reached. */
  const signOut = async (): Promise<void> => {
    const onServer = supabase.auth.signOut().then(({ error }) => !error, () => false);
    const tooLong = new Promise<false>((done) => setTimeout(() => done(false), SIGN_OUT_WAIT_MS));
    if (await Promise.race([onServer, tooLong])) return; // the SIGNED_OUT event did the rest
    await forgetSession();
    show(null);
  };

  return (
    <AuthContext.Provider value={{ user: session?.user ?? null, session, role, isLoading, proven, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
