/**
 * Institutions work in the Ficium Portal, a separate site: applying, signing in and everything after that.
 * A browser goes straight there. The phone app opens it in the system browser and stays open behind it, so this
 * screen has to offer a way on.
 *
 * The address comes from the runtime config (VITE_PORTAL_URL: portal-uat.ficium.net on UAT).
 */
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/features/auth/context/AuthContext";
import { isNativeApp, openExternal } from "@/shared/platform";
import { config } from "@/shared/platform/config";
import { Button } from "@/shared/ui/Button";

const PORTAL = config.portalUrl || "https://portal.ficium.net";

export default function PortalRedirect() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const native = isNativeApp();

  // `replace`: the browser's back button must not come here again, and be sent to the portal again.
  useEffect(() => { void openExternal(PORTAL, { replace: true }); }, []);

  const leave = async () => { if (user) await signOut(); navigate("/", { replace: true }); };

  return (
    <div className="min-h-screen bg-paper flex flex-col items-center justify-center gap-4 px-6 text-center">
      {!native && <div className="w-8 h-8 rounded-full border-2 border-ficium border-t-transparent animate-spin" />}
      <p className="text-ink text-[15px] font-semibold max-w-xs">
        {native ? "This app is for individual clients. Institutions use the Ficium Portal." : "Taking you to the Ficium Portal…"}
      </p>
      <Button onClick={() => void openExternal(PORTAL)}>Open the Ficium Portal</Button>
      <button type="button" onClick={() => void leave()} className="min-h-11 px-3 text-sm font-semibold text-muted">
        {user ? "Sign out" : "Back to home"}
      </button>
    </div>
  );
}
