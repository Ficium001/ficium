import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Mail, ScanLine, Pencil } from "lucide-react";
import { signUpIndividual, verifySignupCode, resendSignupCode } from "@/shared/lib/auth";
import { scanIdDocument } from "@/shared/lib/kycScan";
import { CountrySitePicker } from "@/shared/components/CountrySitePicker";
import { home } from "@/shared/settings/home";
import { usePasswordMin } from "@/shared/settings/passwordMin";
import { Button, Field, Input, DocumentCapture, ScanStatusBanner } from "@/shared/ui";
import { formatMobile, isMobile, toE164 } from "../lib/phone";

// ─────────────────────────────────────────────────────────────────────────────
// AppSignup — individual signup, the same in the iOS/Android app and the
// browser. One task per screen:
//
//   1. Scan NIC        → name, sex, date of birth (and the photo is kept for KYC)
//      (details)       → only when the scan fails or the user wants to edit
//   2. Email + mobile
//   3. Password
//   4. Code from the email → signed in, no trip to the mail app's link
//
// The step lives in the URL (?step=) so the Android back button walks back
// through the steps instead of leaving signup.
// ─────────────────────────────────────────────────────────────────────────────

type Step = "scan" | "details" | "contact" | "password" | "code";

const STEP_NO: Record<Step, number> = { scan: 1, details: 1, contact: 2, password: 3, code: 4 };
const TOTAL = 4;

type Identity = { firstName: string; lastName: string; dateOfBirth: string; sex?: "M" | "F" };
type ScanCarry = { token?: string; number?: string; type?: "national_id" | "passport" };

const emailSchema = z.string().trim().email();

export default function AppSignup() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const step = (params.get("step") as Step | null) ?? "scan";

  const [identity, setIdentity] = useState<Identity>({ firstName: "", lastName: "", dateOfBirth: "" });
  const [scanCarry, setScanCarry] = useState<ScanCarry>({});
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);

  const go = (s: Step) => setParams({ step: s });                       // pushes: back button works
  const identityComplete = !!(identity.firstName.trim() && identity.lastName.trim() && identity.dateOfBirth);

  // A reload or deep link into a later step without the earlier data starts over.
  if ((step === "contact" || step === "password") && !identityComplete) return <Navigate to="?step=scan" replace />;
  if (step === "password" && (!email || !mobile)) return <Navigate to="?step=contact" replace />;
  if (step === "code" && !email) return <Navigate to="?step=scan" replace />;

  return (
    <SignupFrame step={step} onBack={() => navigate(-1)}>
      {step === "scan" && (
        <ScanStep
          onScanned={(id, carry, complete) => {
            setIdentity(id); setScanCarry(carry);
            go(complete ? "contact" : "details");
          }}
          onManual={() => go("details")} />
      )}

      {step === "details" && (
        <DetailsStep initial={identity} onDone={(id) => { setIdentity(id); go("contact"); }} />
      )}

      {step === "contact" && (
        <ContactStep identity={identity} email={email} mobile={mobile} error={contactError}
          onEdit={() => go("details")}
          onDone={(e, m) => { setEmail(e); setMobile(m); setContactError(null); go("password"); }} />
      )}

      {step === "password" && (
        <PasswordStep
          onSubmit={async (password) => {
            const res = await signUpIndividual({
              email, password,
              firstName: identity.firstName.trim(),
              lastName: identity.lastName.trim(),
              dateOfBirth: identity.dateOfBirth,
              gender: identity.sex,
              phone: toE164(mobile) ?? undefined,
              country: home().name, homeMarket: home().country,
              kycScanToken: scanCarry.token,
              kycDocumentNumber: scanCarry.number,
              kycDocumentType: scanCarry.type,
            });
            if (!res.ok) {
              if (res.error.code === "email_already_registered" || res.error.code === "invalid_email") {
                setContactError(res.error.message);
                go("contact");
                return null;
              }
              return res.error.message;
            }
            if (!res.needsEmailConfirmation) { navigate("/dashboard", { replace: true }); return null; }
            setParams({ step: "code" }, { replace: true });             // no "back" into a finished signup
            return null;
          }} />
      )}

      {step === "code" && (
        <CodeStep email={email}
          onVerified={() => navigate("/dashboard", { replace: true })}
          onChangeEmail={() => go("contact")} />
      )}
    </SignupFrame>
  );
}

// ── Frame: back, progress, content, sign-in link ───────────────────────────────

function SignupFrame({ step, onBack, children }: { step: Step; onBack: () => void; children: ReactNode }) {
  const n = STEP_NO[step];
  return (
    <div className="min-h-dvh bg-paper text-ink flex flex-col"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      {/* One phone-width column, centred on wider screens (web) */}
      <div className="w-full max-w-[480px] mx-auto flex-1 flex flex-col sm:pt-8">
      <div className="px-6 pt-4">
        <div className="flex items-center justify-between h-12">
          <button type="button" onClick={onBack} aria-label="Back"
            className="w-10 h-10 -ml-2 rounded-xl grid place-items-center text-ink hover:bg-ink/5">
            <ArrowLeft size={20} />
          </button>
          <span className="text-xs font-semibold text-muted">Step {n} of {TOTAL}</span>
        </div>
        <div className="grid gap-1.5 mt-2" style={{ gridTemplateColumns: `repeat(${TOTAL}, 1fr)` }}
          role="progressbar" aria-valuemin={1} aria-valuemax={TOTAL} aria-valuenow={n}>
          {Array.from({ length: TOTAL }, (_, i) => (
            <span key={i} className={["h-1 rounded-pill transition-colors", i < n ? "bg-ficium" : "bg-ink/10"].join(" ")} />
          ))}
        </div>
      </div>
      <div className="flex-1 flex flex-col px-6 pt-7 pb-6">{children}</div>
      {step !== "code" && (
        <p className="text-center text-sm text-muted pb-5 m-0">
          Already have an account?{" "}
          <Link to="/login" className="text-ficium font-semibold no-underline">Sign in</Link>
        </p>
      )}
      </div>
    </div>
  );
}

function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-6">
      <h1 className="font-display text-[28px] leading-[1.1] font-bold tracking-display m-0">{title}</h1>
      <p className="text-[15px] text-muted mt-2 m-0">{sub}</p>
    </div>
  );
}

/** Pins the step's main action to the bottom of the screen, above the keyboard. */
function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-auto pt-6 flex flex-col gap-3">{children}</div>;
}

// ── 1. Scan NIC ────────────────────────────────────────────────────────────────

function ScanStep({ onScanned, onManual }: {
  onScanned: (id: Identity, carry: ScanCarry, complete: boolean) => void;
  onManual: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<"idle" | "scanning" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [asksCountry, setAsksCountry] = useState<boolean | null>(null);   // null: not known yet, so the camera waits

  const run = async (f: File) => {
    setState("scanning"); setMessage(null);
    try {
      const r = await scanIdDocument(f);
      if (!r.found) {
        setState("error");
        setMessage(r.reason ?? "We couldn't read this card. Try again in good light, or enter your details.");
        return;
      }
      const id: Identity = {
        firstName: r.firstName ?? "", lastName: r.lastName ?? "",
        dateOfBirth: r.dateOfBirth ?? "", sex: r.sex,
      };
      const complete = !!(id.firstName && id.lastName && id.dateOfBirth) && r.confidence !== "low";
      setState("done");
      onScanned(id, { token: r.scanToken, number: r.documentNumber, type: r.documentType }, complete);
    } catch {
      setState("error");
      setMessage("Scan failed. Try again, or enter your details.");
    }
  };

  return (
    <>
      {/* Before the photo: it must go to this country's server, so the camera waits too. */}
      <CountrySitePicker onChoices={setAsksCountry} />
      <Heading title={`Scan your ${home().idName}`} sub="We read your name and date of birth from the card, and keep the photo for your identity check so you won't scan it again." />
      <DocumentCapture icon={<ScanLine size={20} />} title={`Scan the front of your ${home().idName}`} shape="card"
        hint="Place the card flat, in good light."
        file={file}
        onFile={(f) => { setFile(f); if (f) void run(f); else { setState("idle"); setMessage(null); } }}
        inputId="appSignupNic" autoStart={asksCountry === false} />
      {state !== "idle" && (
        <div className="mt-4"><ScanStatusBanner state={state} message={message} scanningLabel="Reading your card…" /></div>
      )}
      <Actions>
        <Button variant="ghost" fullWidth onClick={onManual}>Enter my details instead</Button>
      </Actions>
    </>
  );
}

// ── 1b. Details (scan failed, or edit) ─────────────────────────────────────────

function DetailsStep({ initial, onDone }: { initial: Identity; onDone: (id: Identity) => void }) {
  const [id, setId] = useState<Identity>(initial);
  const [tried, setTried] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const err = {
    firstName: !id.firstName.trim() ? "First name is required" : undefined,
    lastName: !id.lastName.trim() ? "Last name is required" : undefined,
    dateOfBirth: !id.dateOfBirth ? "Date of birth is required" : id.dateOfBirth > today ? "Check the date" : undefined,
  };
  const valid = !err.firstName && !err.lastName && !err.dateOfBirth;

  return (
    <form className="flex-1 flex flex-col" noValidate
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (valid) onDone(id); }}>
      <Heading title="Your details" sub="As they appear on your NIC." />
      <div className="flex flex-col gap-4">
        <Field label="First name" error={tried ? err.firstName : undefined}>
          <Input autoComplete="given-name" value={id.firstName} invalid={tried && !!err.firstName}
            onChange={(e) => setId({ ...id, firstName: e.target.value })} />
        </Field>
        <Field label="Last name" error={tried ? err.lastName : undefined}>
          <Input autoComplete="family-name" value={id.lastName} invalid={tried && !!err.lastName}
            onChange={(e) => setId({ ...id, lastName: e.target.value })} />
        </Field>
        <Field label="Date of birth" error={tried ? err.dateOfBirth : undefined}>
          <Input type="date" autoComplete="bday" max={today} value={id.dateOfBirth} invalid={tried && !!err.dateOfBirth}
            onChange={(e) => setId({ ...id, dateOfBirth: e.target.value })} />
        </Field>
      </div>
      <Actions>
        <Button type="submit" size="lg" fullWidth rightIcon={<ArrowRight size={18} />}>Continue</Button>
      </Actions>
    </form>
  );
}

// ── 2. Email + mobile ──────────────────────────────────────────────────────────

function ContactStep({ identity, email: email0, mobile: mobile0, error, onEdit, onDone }: {
  identity: Identity; email: string; mobile: string; error: string | null;
  onEdit: () => void; onDone: (email: string, mobile: string) => void;
}) {
  const [email, setEmail] = useState(email0);
  const [mobile, setMobile] = useState(formatMobile(mobile0));
  const [tried, setTried] = useState(false);
  const emailErr = !emailSchema.safeParse(email).success ? "Enter a valid email address" : undefined;
  const mobileErr = !isMobile(mobile) ? `Enter a mobile number in ${home().name}${home().mobileExample ? `, like ${home().mobileExample}` : ""}` : undefined;

  return (
    <form className="flex-1 flex flex-col" noValidate
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (!emailErr && !mobileErr) onDone(email.trim().toLowerCase(), mobile); }}>
      <Heading title="How can we reach you?" sub="We'll email you a code to confirm it's you, and use your mobile for sign-in codes." />

      {/* What the scan gave us — one tap to correct */}
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface border border-ink/6 px-4 py-3 mb-5">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold truncate">{identity.firstName} {identity.lastName}</div>
          <div className="text-xs text-muted">Born {formatDob(identity.dateOfBirth)}</div>
        </div>
        <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 text-sm font-semibold text-ficium px-2 py-1">
          <Pencil size={14} /> Edit
        </button>
      </div>

      {error && (
        <div role="alert" className="px-3.5 py-3 mb-4 bg-danger-soft border border-danger-line text-danger-strong rounded-xl text-[13px]">
          {error}{" "}
          {/already exists/i.test(error) && <Link to="/login" className="font-semibold text-danger-strong">Sign in</Link>}
        </div>
      )}

      <div className="flex flex-col gap-4">
        <Field label="Email address" error={tried ? emailErr : undefined}>
          <Input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
            value={email} invalid={tried && !!emailErr} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Mobile number" htmlFor="appSignupMobile" error={tried ? mobileErr : undefined}>
          {/* The wrapper has its own id so Field doesn't put the input's id on it */}
          <div id="appSignupMobileWrap" className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted pointer-events-none">+{home().dialCode}</span>
            <Input id="appSignupMobile" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder={home().mobileExample}
              style={{ paddingLeft: `${28 + 9 * (home().dialCode.length + 1)}px` }} value={mobile} invalid={tried && !!mobileErr}
              onChange={(e) => setMobile(formatMobile(e.target.value))} />
          </div>
        </Field>
      </div>
      <Actions>
        <Button type="submit" size="lg" fullWidth rightIcon={<ArrowRight size={18} />}>Continue</Button>
      </Actions>
    </form>
  );
}

function formatDob(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

// ── 3. Password ────────────────────────────────────────────────────────────────

function PasswordStep({ onSubmit }: { onSubmit: (password: string) => Promise<string | null> }) {
  const min = usePasswordMin();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooShort = password.length < min;

  return (
    <form className="flex-1 flex flex-col" noValidate
      onSubmit={async (e) => {
        e.preventDefault(); setTried(true);
        if (tooShort || busy) return;
        setBusy(true); setError(null);
        try { setError(await onSubmit(password)); } finally { setBusy(false); }
      }}>
      <Heading title="Create a password" sub="You'll use it with your email to sign in." />
      <Field label="Password" htmlFor="appSignupPassword" hint={`At least ${min} characters`} error={tried && tooShort ? `At least ${min} characters` : undefined}>
        <div id="appSignupPasswordWrap" className="relative">
          <Input id="appSignupPassword" type={show ? "text" : "password"} autoComplete="new-password" className="pr-12"
            value={password} invalid={tried && tooShort} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center text-muted">
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </Field>

      {error && (
        <div role="alert" className="px-3.5 py-3 mt-4 bg-danger-soft border border-danger-line text-danger-strong rounded-xl text-[13px]">{error}</div>
      )}

      <Actions>
        <p className="text-center text-xs text-muted m-0">
          By creating an account you agree to our{" "}
          <Link to="/terms" className="text-ficium no-underline">Terms of Use</Link> and{" "}
          <Link to="/privacy" className="text-ficium no-underline">Privacy Notice</Link>.
        </p>
        <Button type="submit" size="lg" fullWidth loading={busy} rightIcon={!busy && <ArrowRight size={18} />}>
          Create account
        </Button>
      </Actions>
    </form>
  );
}

// ── 4. Code from the email ─────────────────────────────────────────────────────

const RESEND_AFTER_S = 60;

function CodeStep({ email, onVerified, onChangeEmail }: {
  email: string; onVerified: () => void; onChangeEmail: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [wait, setWait] = useState(RESEND_AFTER_S);
  const submitted = useRef<string | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const verify = async (value: string) => {
    if (busy || submitted.current === value) return;
    submitted.current = value;
    setBusy(true); setError(null); setInfo(null);
    const r = await verifySignupCode(email, value);
    setBusy(false);
    if (r.ok) { onVerified(); return; }
    setError(r.error.message);
  };

  return (
    <form className="flex-1 flex flex-col" noValidate
      onSubmit={(e) => { e.preventDefault(); if (code.length >= 6) { submitted.current = null; void verify(code); } }}>
      <div className="w-14 h-14 rounded-2xl bg-ficium/10 text-ficium grid place-items-center mb-5"><Mail size={26} /></div>
      <Heading title="Enter the code" sub={`We sent a code to ${email}. It may take a minute to arrive.`} />

      <Input aria-label="Code from the email" inputMode="numeric" autoComplete="one-time-code" maxLength={10}
        className="text-center text-2xl font-display font-bold tracking-[0.4em]"
        value={code} invalid={!!error}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, 10);
          setCode(v); setError(null);
          if (v.length === 6) void verify(v);       // most projects send 6 digits; longer codes use the button
        }} />

      {error && <div role="alert" className="text-[13px] text-danger-strong mt-3">{error}</div>}
      {info && <div role="status" className="text-[13px] text-good mt-3">{info}</div>}

      <div className="flex items-center justify-between mt-5 text-sm">
        <button type="button" onClick={onChangeEmail} className="font-semibold text-muted">Change email</button>
        <button type="button" disabled={wait > 0}
          onClick={async () => {
            setError(null); setInfo(null);
            const r = await resendSignupCode(email);
            if (r.ok) { setInfo("New code sent."); setWait(RESEND_AFTER_S); submitted.current = null; }
            else setError(r.message);
          }}
          className="font-semibold text-ficium disabled:text-muted">
          {wait > 0 ? `Resend in ${wait}s` : "Resend code"}
        </button>
      </div>

      {/* If the email holds a link rather than a code, the link confirms the
          account in the browser; the person then signs in here. */}
      <p className="text-[13px] text-muted mt-6 m-0">
        Email has a link instead of a code? Tap it, then{" "}
        <Link to="/login" className="text-ficium font-semibold no-underline">sign in here</Link>.
      </p>

      <Actions>
        <Button type="submit" size="lg" fullWidth loading={busy} disabled={code.length < 6}>Verify</Button>
      </Actions>
    </form>
  );
}
