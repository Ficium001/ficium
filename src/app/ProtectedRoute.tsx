import { Navigate, useLocation, type Location } from "react-router-dom";
import type { ReactNode } from "react";
import PortalRedirect from "@/shared/components/PortalRedirect";
import { useAuth } from "../features/auth/context/AuthContext";

/** Where to go back to after signing in: the whole address, or an emailed link would open on the wrong tab. */
const comeBack = (l: Location) => ({ from: `${l.pathname}${l.search}${l.hash}` });

/**
 * Requires authentication AND role = client.
 * Institution and admin users belong in the Ficium Portal.
 */
export function ClientOnlyRoute({ children }: { children: ReactNode }) {
  const { user, role, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" state={comeBack(location)} replace />;
  if (role === "bank" || role === "admin") return <PortalRedirect />;

  return <>{children}</>;
}

/**
 * Routes only visible when logged out. This is also what moves someone on once they have signed in.
 */
export function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { user, role, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <LoadingScreen />;

  if (user && role) {
    if (role === "bank" || role === "admin") return <PortalRedirect />;
    return <Navigate to={(location.state as { from?: string } | null)?.from ?? "/dashboard"} replace />;
  }

  return <>{children}</>;
}

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-paper flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 rounded-full border-[3px] border-ink/15 border-t-ficium animate-spin" />
        <p className="text-sm text-muted">Loading…</p>
      </div>
    </div>
  );
}
