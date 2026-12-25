import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode }     from "react";
import type { Session, User } from "@supabase/auth-js";
import { api }                from "../../../shared/lib/api";
import { supabase }           from "../../../shared/lib/supabase";
import { queryClient }        from "../../../core/query-client";
import { getProfileSummary }  from "../../../individual/dashboard/api/profile";
import { getMyRequests }      from "../../../individual/requests/api/requests";

type UserRole = "client" | "bank" | "admin";

type AuthContextValue = {
  user:      User | null;
  session:   Session | null;
  role:      UserRole | null;
  isLoading: boolean;
  signOut:   () => Promise<void>;
};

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
    void api.get<{ role: UserRole | null }>("/role").then(({ data }) => {
      if (roleUserId.current !== userId) return; // signed out or switched user meanwhile
      if (!data?.role) {
        roleUserId.current = null; // let the next auth event retry
        // Keep the optimistic 'client' default: never sign out over a failed call.
        return;
      }
      setRole(data.role);
      if (data.role === "client") prefetchDashboardData();
    });
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      resetCacheForUser(data.session?.user?.id ?? null);
      setSession(data.session);
      // Unblock the app immediately — role resolves in background
      setIsLoading(false);
      if (data.session?.user && roleUserId.current !== data.session.user.id) {
        setRole("client"); // optimistic default so nav renders immediately
        resolveRole(data.session.user.id);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      resetCacheForUser(newSession?.user?.id ?? null);
      setSession(newSession);
      if (newSession?.user) {
        if (roleUserId.current !== newSession.user.id) setRole("client"); // optimistic default
        resolveRole(newSession.user.id);
      } else {
        roleUserId.current = null;
        setRole(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const signOut = async (): Promise<void> => {
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ user: session?.user ?? null, session, role, isLoading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
