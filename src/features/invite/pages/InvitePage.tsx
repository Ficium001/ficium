import { useEffect, useState, type ReactNode } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { Loader2, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { FiciumLogo } from "@/shared/ui/FiciumLogo";
import { Button, LoadError } from "@/shared/ui";
import { cantLoad } from "@/shared/lib/loadState";
import { useProfile } from "@/individual/dashboard/hooks/useDashboard";
import { useCatalog } from "@/individual/requests/catalog/useCatalog";
import { IncomeStep } from "@/individual/requests/income/IncomeStep";
import { needsIncome, useIncome } from "@/individual/requests/income/income";
import { previewInvitation, respondToInvitation, type InvitationPreview } from "@/individual/couple/api/couple";
import { homeCurrency, locale } from "@/shared/settings/home";

function money(n: number, currency = homeCurrency()): string {
  return `${currency} ${new Intl.NumberFormat(locale()).format(n)}`;
}

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { user, isLoading: authLoading } = useAuth();

  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [responding, setResponding] = useState<"accept" | "decline" | null>(null);
  const [responded, setResponded] = useState<"accepted" | "declined" | null>(null);
  const [respondError, setRespondError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    previewInvitation(token).then((result) => {
      if (result.ok) setPreview(result.data);
      else setLoadError(result.error);
      setLoading(false);
    });
  }, [token]);

  const respond = async (action: "accept" | "decline") => {
    if (!token) return;
    setResponding(action);
    setRespondError(null);
    const result = await respondToInvitation(token, action);
    setResponding(null);
    if (!result.ok) { setRespondError(result.error); return; }
    setResponded(action === "accept" ? "accepted" : "declined");
    if (action === "accept") setTimeout(() => navigate("/couple"), 2000);
  };

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-paper flex items-center justify-center">
        <Loader2 size={28} className="text-ficium animate-spin" />
      </div>
    );
  }

  if (loadError || !preview) {
    return (
      <div className="min-h-screen bg-paper flex flex-col items-center justify-center px-6 text-center">
        <AlertTriangle size={32} className="text-warn mb-4" />
        <h1 className="font-display text-xl font-bold text-ink mb-2">This invitation isn't available</h1>
        <p className="text-[13px] text-muted mb-6">{loadError ?? "It may have expired or already been used."}</p>
        <Link to="/dashboard" className="text-[13px] font-bold text-ficium no-underline">Go to dashboard</Link>
      </div>
    );
  }

  if (preview.status !== "pending") {
    return (
      <div className="min-h-screen bg-paper flex flex-col items-center justify-center px-6 text-center">
        <XCircle size={32} className="text-muted mb-4" />
        <h1 className="font-display text-xl font-bold text-ink mb-2">
          {preview.status === "accepted" ? "Already accepted" : preview.status === "declined" ? "Already declined" : "No longer active"}
        </h1>
        <Link to="/dashboard" className="text-[13px] font-bold text-ficium no-underline">Go to dashboard</Link>
      </div>
    );
  }

  if (responded) {
    return (
      <div className="min-h-screen bg-paper flex flex-col items-center justify-center px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-good/10 grid place-items-center mb-5">
          <CheckCircle2 size={30} className="text-good" />
        </div>
        <h1 className="font-display text-xl font-bold text-ink mb-2">
          {responded === "accepted" ? "You're in!" : "Invitation declined"}
        </h1>
        <p className="text-[13px] text-muted">
          {responded === "accepted" ? `Taking you to your joint requests…` : "We told the person who invited you."}
        </p>
      </div>
    );
  }

  const asked = preview.request;
  const amount = asked ? money(asked.amount, asked.currency) : "";
  const product = asked?.productType.replace(/_/g, " ") ?? "request";
  const from = preview.inviterFirstName;
  const loan = !!asked && needsIncome(asked.productType);

  return (
    <div className="min-h-screen bg-paper flex flex-col">
      <div className="max-w-[460px] w-full mx-auto px-6 pt-10 pb-10 flex-1 flex flex-col">
        <FiciumLogo className="h-6 mb-8 self-start" />
        <h1 className="font-display text-[24px] font-extrabold text-ink leading-tight mb-2">{from} invited you to a joint request</h1>
        <p className="text-[15px] text-muted leading-relaxed mb-6">
          A {product} for {amount}. {loan ? `If a bank lends the money, you both owe it: the bank can ask either of you for all of it.` : "It would belong to both of you."}
        </p>

        {!user ? (
          <>
            <p className="text-[14px] text-ink leading-relaxed mb-5">Log in or create an account to answer. You check your ID once{loan ? " and say what you earn" : ""}, then decide.</p>
            <Button className="w-full mb-3" onClick={() => navigate("/login", { state: { from: `/invite/${token}` } })}>Log in</Button>
            <Button variant="secondary" className="w-full" onClick={() => navigate("/register/individual", { state: { from: `/invite/${token}` } })}>Create an account</Button>
          </>
        ) : (
          <Answer preview={preview} loan={loan} responding={responding} error={respondError} onRespond={(a) => void respond(a)} />
        )}
      </div>
    </div>
  );
}

/** Signed in: ID, then income for a loan, then what is shared, then yes or no. No is there at every step. */
function Answer({ preview, loan, responding, error, onRespond }: {
  preview: InvitationPreview; loan: boolean; responding: "accept" | "decline" | null; error: string | null; onRespond: (a: "accept" | "decline") => void;
}) {
  const profile = useProfile();
  const income = useIncome(loan);
  const { catalog } = useCatalog();
  const [agreed, setAgreed] = useState(false);
  const from = preview.inviterFirstName;
  const kyc = profile.data?.kycStatus;
  const asked = preview.request;
  const failed = cantLoad(profile) || (loan && cantLoad(income));

  let step: ReactNode;
  if (failed) step = <LoadError what="Your profile" of={loan ? [profile, income] : [profile]} />;
  else if (!profile.data || (loan && !income.data)) step = <Loader2 size={24} className="text-ficium animate-spin my-6 mx-auto" aria-label="Loading" />;
  else if (kyc !== "verified") {
    const waiting = kyc === "pending_review" || kyc === "under_review";
    step = (
      <div className="rounded-2xl bg-white border border-line p-5 mb-3">
        <h2 className="text-[16px] font-bold text-ink">{waiting ? "We are checking your ID" : "First, check your ID"}</h2>
        <p className="text-[14px] text-muted mt-1 leading-relaxed">{waiting ? "Open this link again when it is done. We tell you." : "It takes a few minutes. Then open the link in your email again."}</p>
        {!waiting && <Link to="/onboarding/kyc" className="mt-4 min-h-12 grid place-items-center rounded-xl bg-ficium text-white text-[15px] font-semibold no-underline">Check my ID</Link>}
      </div>
    );
  } else if (loan && income.data && !income.data.current) {
    step = <div className="mb-3"><IncomeStep saved={income.data} fx={catalog.fx} ratePct={9}
      ask={{ productType: asked!.productType, amount: 0, termMonths: 0 }} onDone={() => void income.refetch()} /></div>;
  } else {
    step = (
      <>
        <section aria-labelledby="shared" className="rounded-2xl bg-white border border-line p-5 mb-4">
          <h2 id="shared" className="text-[16px] font-bold text-ink">What is shared about you</h2>
          <dl className="mt-3 space-y-3 text-[14px] leading-relaxed">
            <div><dt className="font-semibold text-ink">Now, with the banks</dt>
              <dd className="text-muted">{loan ? "Your age, work, income, whether you added a payslip, the loans you repay and your Ficium group." : "Your age and work, and your income, loans and Ficium group if they are in your profile."} What you own less what you owe is added to {from}'s, and banks see a range. Not your name.</dd></div>
            <div><dt className="font-semibold text-ink">If {from} accepts an offer, with that bank only</dt>
              <dd className="text-muted">Your name, email, phone, address, date of birth and ID number.</dd></div>
            <div><dt className="font-semibold text-ink">With {from}</dt>
              <dd className="text-muted">Your name, and that you agreed. Not your figures.</dd></div>
          </dl>
        </section>
        <p className="text-[14px] text-muted leading-relaxed mb-4">{from} chooses the offer. You can leave until then, under Couple. Nothing binds you before you sign with the bank.</p>
        <label className="flex items-start gap-3 mb-4 cursor-pointer">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="w-5 h-5 mt-0.5 accent-ficium shrink-0" />
          <span className="text-[15px] text-ink leading-relaxed">I agree to ask for this together with {from}, and to this information being shared.</span>
        </label>
        <Button className="w-full mb-3" disabled={!agreed || responding !== null} onClick={() => onRespond("accept")}>{responding === "accept" ? "One moment…" : "Agree and join"}</Button>
      </>
    );
  }
  return (
    <>
      {step}
      {error && <p role="alert" className="text-[14px] text-danger-strong mb-3">{error}</p>}
      <Button variant="secondary" className="w-full" disabled={responding !== null} onClick={() => onRespond("decline")}>{responding === "decline" ? "Declining…" : "No, decline"}</Button>
    </>
  );
}
