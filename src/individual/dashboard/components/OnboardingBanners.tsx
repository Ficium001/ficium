import { Link }                  from "react-router-dom";
import { ShieldAlert, BookOpen } from "lucide-react";

interface OnboardingBannersProps {
  kycVerified: boolean;
  /** The ID was sent and we are checking it: nothing for the client to do. */
  kycInReview?: boolean;
  hasDossier:  boolean;
}

// Solid-color banners — fully readable on both dark and light backgrounds.
export function OnboardingBanners({ kycVerified, kycInReview = false, hasDossier }: OnboardingBannersProps) {
  return (
    <>
      {!kycVerified && (
        <div className="flex items-center gap-3 px-4 py-4 mb-4 rounded-2xl"
             style={{ background: "var(--color-warning)", boxShadow: "0 4px 20px color-mix(in srgb, var(--color-warning) 30%, transparent)" }}>
          <div className="w-9 h-9 rounded-xl bg-white/20 grid place-items-center shrink-0">
            <ShieldAlert size={18} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[14px] sm:text-[15px] font-bold text-white leading-tight">
              {kycInReview ? "We're checking your ID" : "Finish verifying your identity"}
            </div>
            <div className="text-[12px] text-white/80 mt-0.5">
              You can post a request once you're verified.
            </div>
          </div>
          <Link to={kycInReview ? "/onboarding/kyc-pending" : "/onboarding/kyc"}
                className="text-[13px] font-bold text-white no-underline shrink-0 bg-white/20 px-3 py-1.5 rounded-pill hover:bg-white/30 transition-colors">
            {kycInReview ? "Status →" : "Resume →"}
          </Link>
        </div>
      )}
      {kycVerified && !hasDossier && (
        <div className="flex items-center gap-3 px-4 py-4 mb-4 rounded-2xl"
             style={{ background: "var(--color-primary)", boxShadow: "0 4px 20px color-mix(in srgb, var(--color-primary) 30%, transparent)" }}>
          <div className="w-9 h-9 rounded-xl bg-white/20 grid place-items-center shrink-0">
            <BookOpen size={18} className="text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[14px] sm:text-[15px] font-bold text-white leading-tight">
              Complete your financial profile
            </div>
            <div className="text-[12px] text-white/80 mt-0.5">
              Banks need this to bid accurately.
            </div>
          </div>
          <Link to="/onboarding/dossier"
                className="text-[13px] font-bold text-white no-underline shrink-0 bg-white/20 px-3 py-1.5 rounded-pill hover:bg-white/30 transition-colors">
            Start →
          </Link>
        </div>
      )}
    </>
  );
}
