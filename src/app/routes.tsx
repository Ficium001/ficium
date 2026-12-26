import { lazy, Suspense, Component } from "react";
import type { ReactNode, ErrorInfo } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import { PublicOnlyRoute, ClientOnlyRoute } from "./ProtectedRoute";

// Splash is the anonymous landing route — keep it eager so it paints immediately.
import Splash    from "../features/marketing/pages/Splash";
import PortalRedirect from "../shared/components/PortalRedirect";
import { isChunkError, reloadForNewVersion } from "./chunkReload";
import { isNativeApp } from "../shared/platform/runtime";

// Login pulls in react-hook-form + zod + @hookform/resolvers. Importing it
// statically forced that entire chunk (~124 kB raw) into the first-paint
// bundle for every visitor, including those who only ever see the splash page.
// Lazy so the form stack loads when a form is actually reached.
const Login       = lazy(() => import("../features/auth/pages/Login"));
const CheckEmail  = lazy(() => import("../features/auth/pages/CheckEmail"));

const RegisterTypeSelect  = lazy(() => import("../features/auth/pages/RegisterTypeSelect"));
// App only (iOS/Android): first-launch intro and the step-by-step signup.
const AppWelcome          = lazy(() => import("../features/welcome/pages/AppWelcome"));
const AppSignup           = lazy(() => import("../individual/signup/pages/AppSignup"));
const ApplyInstitution    = lazy(() => import("../features/auth/pages/ApplyInstitution"));
const VerifyInstitutionApplication = lazy(() => import("../features/auth/pages/VerifyInstitutionApplication"));
const ForgotPassword      = lazy(() => import("../features/auth/pages/ForgotPassword"));
const ResetPassword       = lazy(() => import("../features/auth/pages/ResetPassword"));
const HowItWorks          = lazy(() => import("../features/marketing/pages/HowItWorks"));
const TermsPage           = lazy(() => import("../features/legal/pages/LegalPage").then(m => ({ default: m.TermsPage })));
const PrivacyPage         = lazy(() => import("../features/legal/pages/LegalPage").then(m => ({ default: m.PrivacyPage })));
const DeleteAccountPage   = lazy(() => import("../features/legal/pages/DeleteAccountPage").then(m => ({ default: m.DeleteAccountPage })));
const NotFound            = lazy(() => import("../shared/pages/NotFound"));

const Dashboard           = lazy(() => import("../individual/dashboard/pages/Dashboard"));
const Offers              = lazy(() => import("../individual/offers/pages/Offers"));
const Profile             = lazy(() => import("../individual/dashboard/pages/Profile"));
const CloseAccount        = lazy(() => import("../individual/account/pages/CloseAccount"));
const YourAlerts          = lazy(() => import("../individual/account/pages/YourAlerts"));
const Security            = lazy(() => import("../individual/account/pages/Security"));
const Kyc                 = lazy(() => import("../individual/onboarding/pages/Kyc"));
const KycPending          = lazy(() => import("../individual/onboarding/pages/KycPending"));
const Dossier             = lazy(() => import("../individual/onboarding/pages/Dossier"));
const Requests            = lazy(() => import("../individual/requests/pages/Requests"));
const NewRequest          = lazy(() => import("../individual/requests/pages/NewRequest"));
const RequestDetail       = lazy(() => import("../individual/requests/pages/RequestDetail"));
const Alerts              = lazy(() => import("../individual/alerts/pages/Alerts"));
const Markets             = lazy(() => import("../individual/markets/pages/Markets"));
const Advisor             = lazy(() => import("../individual/advisor/pages/Advisor"));
const ClientAudit         = lazy(() => import("../individual/audit/pages/ClientAudit"));
const MoneyPage           = lazy(() => import("../individual/money/pages/Money"));
const Vault               = lazy(() => import("../individual/vault/pages/Vault"));
const Help                = lazy(() => import("../individual/help/pages/Help"));
const Couple              = lazy(() => import("../individual/couple/pages/Couple"));
const InvitePage          = lazy(() => import("../features/invite/pages/InvitePage"));

// ── Institution app ───────────────────────────────────────────
// Institution & admin experiences now live in the Ficium Portal (canonical).
// The App no longer handles institution registration either — see the
// /register/institution and /institution/* redirects below.

function PageLoader() {
  return (
    <div className="min-h-screen bg-paper flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-ficium border-t-transparent animate-spin" />
    </div>
  );
}

class ChunkErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(err: Error, _info: ErrorInfo) {
    if (isChunkError(err)) reloadForNewVersion();
  }
  render() {
    const { error } = this.state;
    if (error) {
      return (
        <div className="min-h-screen bg-paper flex flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-ink font-semibold">Something went wrong loading this page.</p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-ficium text-white rounded-xl text-sm font-semibold"
          >
            Reload
          </button>
          {/* Shown so a screenshot says what broke. Browser error text only, no data. */}
          <p className="text-[11px] text-muted max-w-xs break-words">{String(error.message).slice(0, 160)}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

function S({ children }: { children: React.ReactNode }) {
  return (
    <ChunkErrorBoundary>
      <Suspense fallback={<PageLoader />}>{children}</Suspense>
    </ChunkErrorBoundary>
  );
}

// Decided once at startup: the shell never changes while the app runs.
const NATIVE = isNativeApp();

export const router = createBrowserRouter([

  // The app opens on a short intro (then sign-in); the web keeps the marketing page.
  { path: "/",                       element: NATIVE ? <S><PublicOnlyRoute><AppWelcome /></PublicOnlyRoute></S> : <Splash /> },
  { path: "/how-it-works",           element: <S><HowItWorks /></S> },
  { path: "/terms",                  element: <S><TermsPage /></S> },
  { path: "/privacy",                element: <S><PrivacyPage /></S> },
  // Public by design: Google Play needs account-deletion instructions that work without signing in.
  { path: "/delete-account",         element: <S><DeleteAccountPage /></S> },
  { path: "/onboarding/check-email", element: <S><CheckEmail /></S> },
  { path: "/invite/:token",          element: <S><InvitePage /></S> },

  { path: "/login",                  element: <S><PublicOnlyRoute><Login /></PublicOnlyRoute></S> },
  { path: "/forgot-password",        element: <S><ForgotPassword /></S> },
  { path: "/auth/reset-password",    element: <S><ResetPassword /></S> },
  // The app is for individuals: no account-type choice (institutions apply on the web).
  { path: "/register",               element: NATIVE ? <Navigate to="/register/individual" replace /> : <S><RegisterTypeSelect /></S> },
  // Same step-by-step signup in the app and the browser.
  { path: "/register/individual",    element: <S><PublicOnlyRoute><AppSignup /></PublicOnlyRoute></S> },
  // /register/business returns with the SME phase (the old page is in git history, commit 860628e).

  // Institutions APPLY here (public, no account): the portal is restrictive and has no
  // public registration. After a contract Ficium provisions the institution, whose
  // administrator is invited by email and signs in on the portal.
  { path: "/register/institution",   element: <S><ApplyInstitution /></S> },
  { path: "/request-access/verify",  element: <S><VerifyInstitutionApplication /></S> },
  { path: "/request-access",         element: <Navigate to="/register/institution" replace /> },

  { path: "/dashboard",              element: <ClientOnlyRoute><S><Dashboard /></S></ClientOnlyRoute> },
  { path: "/profile",                element: <ClientOnlyRoute><S><Profile /></S></ClientOnlyRoute> },
  { path: "/profile/close",          element: <ClientOnlyRoute><S><CloseAccount /></S></ClientOnlyRoute> },
  { path: "/profile/alerts",         element: <ClientOnlyRoute><S><YourAlerts /></S></ClientOnlyRoute> },
  { path: "/security",               element: <ClientOnlyRoute><S><Security /></S></ClientOnlyRoute> },
  { path: "/onboarding/kyc",         element: <ClientOnlyRoute><S><Kyc /></S></ClientOnlyRoute> },
  { path: "/onboarding/kyc-pending", element: <ClientOnlyRoute><S><KycPending /></S></ClientOnlyRoute> },
  { path: "/onboarding/dossier",     element: <ClientOnlyRoute><S><Dossier /></S></ClientOnlyRoute> },
  { path: "/requests",               element: <ClientOnlyRoute><S><Requests /></S></ClientOnlyRoute> },
  { path: "/requests/new",           element: <ClientOnlyRoute><S><NewRequest /></S></ClientOnlyRoute> },
  { path: "/requests/:id",           element: <ClientOnlyRoute><S><RequestDetail /></S></ClientOnlyRoute> },
  { path: "/offers",                 element: <ClientOnlyRoute><S><Offers /></S></ClientOnlyRoute> },
  { path: "/alerts",                 element: <ClientOnlyRoute><S><Alerts /></S></ClientOnlyRoute> },
  { path: "/markets",                element: <ClientOnlyRoute><S><Markets /></S></ClientOnlyRoute> },
  { path: "/advisor",                element: <ClientOnlyRoute><S><Advisor /></S></ClientOnlyRoute> },
  { path: "/activity",               element: <ClientOnlyRoute><S><ClientAudit /></S></ClientOnlyRoute> },
  { path: "/money",                  element: <ClientOnlyRoute><S><MoneyPage /></S></ClientOnlyRoute> },
  { path: "/vault",                  element: <ClientOnlyRoute><S><Vault /></S></ClientOnlyRoute> },
  { path: "/help",                   element: <ClientOnlyRoute><S><Help /></S></ClientOnlyRoute> },
  { path: "/couple",                 element: <ClientOnlyRoute><S><Couple /></S></ClientOnlyRoute> },

  // Dead route redirects
  // Old money pages, merged into /money (Oct 2026)
  { path: "/finances",               element: <Navigate to="/money?tab=accounts" replace /> },
  { path: "/networth",               element: <Navigate to="/money?tab=assets" replace /> },
  { path: "/portfolio",              element: <Navigate to="/money" replace /> },
  { path: "/health",                 element: <Navigate to="/money?tab=health" replace /> },
  { path: "/tools",                  element: <Navigate to="/money?tab=calculators" replace /> },
  { path: "/tools/roi",              element: <Navigate to="/money?tab=calculators&tool=roi" replace /> },
  { path: "/goals",                  element: <Navigate to="/requests" replace /> },
  { path: "/goals/*",               element: <Navigate to="/requests" replace /> },
  { path: "/journeys",               element: <Navigate to="/requests" replace /> },
  { path: "/journeys/*",             element: <Navigate to="/requests" replace /> },

  // ── Institution app → moved to ficium-portal ────────────────
  { path: "/institution",            element: <PortalRedirect /> },
  { path: "/institution/*",          element: <PortalRedirect /> },

  { path: "*", element: <S><NotFound /></S> },
]);

