import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { AlertCircle, ArrowLeft, ArrowRight, Bell, Check, Eye, EyeOff, Mail, MessageCircle, MessageSquare, Smartphone, User } from "lucide-react";
import {
  finishSignup, saveSignupDetails, sendSignupCode, signupUnfinished, verifyPhoneCode,
  type CodeChannel, type SignupDetails,
} from "@/shared/lib/auth";
import { scanIdDocument } from "@/shared/lib/kycScan";
import { usePasswordMin } from "@/shared/settings/passwordMin";
import { Button, Input } from "@/shared/ui";
import { LIVE_COUNTRIES, ageFrom, localDigits, toE164, type Country, type IdDocument } from "@/shared/config/countries";
import { ScanIdScreen } from "../components/ScanIdScreen";
import { useAuth } from "@/features/auth/context/AuthContext";

// ─────────────────────────────────────────────────────────────────────────────
// AppSignup: sign-up, the same in the app and the browser, as designed.
//
//   1. Your ID        scan (NIC / passport) → "Is this you?" (where you live,
//                     name, date of birth and age). Typing is the fallback.
//   2. Mobile number  + how to get the code (SMS / WhatsApp, as enabled)
//   3. Code           proves the number; only then are the details saved
//   4. Password       + optional email, agreement to the terms → Home
//
// The mobile number is the sign-in ID. A number that already has a finished
// account goes to "Welcome back" (sign in), never straight in.
// Country rules come from shared/config/countries; with one live country the
// country is chosen for the person (no screen).
// The step is in the URL (?step=) so the Android back button walks the steps.
// ─────────────────────────────────────────────────────────────────────────────

type Step = "scan" | "details" | "mobile" | "code" | "secure" | "elsewhere" | "registered";
const STEP_NO: Partial<Record<Step, number>> = { scan: 1, details: 1, mobile: 2, code: 3, secure: 4 };
const TOTAL = 4;
const emailSchema = z.string().trim().email();

type Identity = { firstName: string; lastName: string; dateOfBirth: string; sex?: "M" | "F"; dobUnsure?: boolean };
type ScanCarry = { token?: string; number?: string; type?: "national_id" | "passport"; preview?: string };

export default function AppSignup() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const step = (params.get("step") as Step | null) ?? "scan";
  const country: Country = LIVE_COUNTRIES[0];

  const [doc, setDoc] = useState<IdDocument>(country.ids[0]);
  const [identity, setIdentity] = useState<Identity>({ firstName: "", lastName: "", dateOfBirth: "" });
  const [scan, setScan] = useState<ScanCarry>({});
  const [phone, setPhone] = useState("");                    // E.164
  const [channel, setChannel] = useState<CodeChannel>("sms");
  const [reading, setReading] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  // Signed in already: a finished account goes home; one that proved its
  // number but has no password yet comes back to the password step.
  // (This page isn't behind "logged-out only": the code signs the person in
  // before step 4.)
  const { user, isLoading } = useAuth();
  const finished = !!user && !signupUnfinished(user);
  const detailsSaved = user?.user_metadata?.signup_details_saved === true;
  const [saveError, setSaveError] = useState<string | null>(null);
  const midSignup = step === "secure" || step === "registered" || step === "code";

  const go = (s: Step) => setParams({ step: s });              // pushes: back button works
  const replace = (s: Step) => setParams({ step: s }, { replace: true });
  const identityOk = !!(identity.firstName.trim() && identity.lastName.trim() && identity.dateOfBirth);

  if (!isLoading && user && finished && step !== "registered") return <Navigate to="/dashboard" replace />;
  if (!isLoading && user && !finished && detailsSaved && !midSignup) return <Navigate to="?step=secure" replace />;
  // A reload or deep link into a later step without the earlier data starts over.
  if ((step === "mobile" || step === "code") && !identityOk) return <Navigate to="?step=scan" replace />;
  if (step === "code" && !phone) return <Navigate to="?step=mobile" replace />;
  if (step === "secure" && !isLoading && (!user || !detailsSaved)) return <Navigate to="?step=scan" replace />;

  // Only once the number is proved. If it fails, "Is this you?" shows why and tries again without a new code.
  const save = async (id: Identity) => {
    setSaveError(null);
    const details: SignupDetails = {
      firstName: id.firstName.trim(), lastName: id.lastName.trim(),
      dateOfBirth: id.dateOfBirth, gender: id.sex, country: country.code,
      kycScanToken: scan.token, kycDocumentNumber: scan.number, kycDocumentType: scan.type,
    };
    const r = await saveSignupDetails(details);
    if (r.ok) replace("secure"); else { setSaveError(r.message); replace("details"); }
  };

  const readScan = async (file: File) => {
    setReading(true); setScanMessage(null);
    try {
      const r = await scanIdDocument(file);
      if (!r.found) { setScanMessage(r.reason ?? "We couldn't read this card. Try again in good light, or type your details."); return; }
      setIdentity({
        firstName: r.firstName ?? "", lastName: r.lastName ?? "", dateOfBirth: r.dateOfBirth ?? "", sex: r.sex,
        dobUnsure: r.confidence === "low" || !r.dateOfBirth,
      });
      setScan({ token: r.scanToken, number: r.documentNumber, type: r.documentType ?? doc.id, preview: URL.createObjectURL(file) });
      go("details");
    } catch {
      setScanMessage("Scan failed. Try again, or type your details.");
    } finally {
      setReading(false);
    }
  };

  if (step === "scan") {
    return (
      <ScanIdScreen country={country} doc={doc} onDoc={setDoc} stepLabel={`1 of ${TOTAL}`}
        reading={reading} message={scanMessage} onFile={(f) => void readScan(f)}
        onManual={() => { setScan({}); go("details"); }} onBack={() => navigate(-1)} />
    );
  }

  return (
    <Frame step={step} onBack={() => navigate(-1)}>
      {step === "details" && (
        <DetailsStep country={country} doc={doc} scan={scan} initial={identity} error={saveError}
          onRescan={() => go("scan")} onElsewhere={() => go("elsewhere")}
          onDone={async (id) => { setIdentity(id); if (user && !finished) await save(id); else go("mobile"); }} />
      )}
      {step === "mobile" && (
        <MobileStep country={country} phone={phone} channel={channel}
          onSent={(p, c) => { setPhone(p); setChannel(c); go("code"); }} />
      )}
      {step === "code" && (
        <CodeStep country={country} phone={phone} channel={channel}
          onChannel={setChannel}
          onVerified={async (existing) => { if (existing) replace("registered"); else await save(identity); }}
          onWrongNumber={() => go("mobile")} />
      )}
      {step === "secure" && <SecureStep country={country} phone={phone || (user?.phone ? `+${user.phone}` : "")} onDone={() => navigate("/dashboard", { replace: true })} />}
      {step === "elsewhere" && <ElsewhereStep country={country} onBack={() => navigate(-1)} />}
      {step === "registered" && (
        <RegisteredStep name={identity.firstName} onSignIn={() => navigate("/login", { replace: true })} onNotMine={() => go("mobile")} />
      )}
    </Frame>
  );
}

// ── Frame: back, progress, content ─────────────────────────────────────────────

function Frame({ step, onBack, children }: { step: Step; onBack: () => void; children: ReactNode }) {
  const n = STEP_NO[step];
  return (
    <div className="min-h-dvh bg-canvas text-fg flex flex-col"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      {/* One phone-width column, centred on wider screens (web) */}
      <div className="w-full max-w-[480px] mx-auto flex-1 flex flex-col sm:pt-8">
        <div className="px-6 pt-[52px] sm:pt-4">
          <div className="flex items-center justify-between h-11">
            <button type="button" onClick={onBack} aria-label="Back"
              className="w-11 h-11 -ml-2.5 grid place-items-center text-fg rounded-xl hover:bg-fg/5">
              <ArrowLeft size={22} />
            </button>
            {n && <span className="text-[13px] font-semibold text-fg-muted">{n} of {TOTAL}</span>}
          </div>
          {n && (
            <div className="grid gap-1.5 mt-1.5" style={{ gridTemplateColumns: `repeat(${TOTAL}, minmax(0, 1fr))` }}
              role="progressbar" aria-valuemin={1} aria-valuemax={TOTAL} aria-valuenow={n} aria-label={`Step ${n} of ${TOTAL}`}>
              {Array.from({ length: TOTAL }, (_, i) => (
                <span key={i} className={["h-1 rounded-pill transition-colors", i < n ? "bg-primary" : "bg-fg/10"].join(" ")} />
              ))}
            </div>
          )}
        </div>
        <div className="flex-1 flex flex-col px-6 pt-6 pb-[34px]">{children}</div>
      </div>
    </div>
  );
}

function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-5">
      <h1 className="font-display text-[30px] leading-[1.08] font-bold tracking-display m-0">{title}</h1>
      <p className="text-[15px] leading-normal text-fg-muted mt-2.5 m-0">{sub}</p>
    </div>
  );
}

/** The step's main action, pinned to the bottom of the screen. */
function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-auto pt-6 flex flex-col gap-3">{children}</div>;
}

function Label({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return <label htmlFor={htmlFor} className="block text-[13px] font-semibold mb-1.5">{children}</label>;
}

function Flag({ country }: { country: Country }) {
  return <img src={`/flags/${country.code.toLowerCase()}.svg`} alt="" className="w-[30px] h-5 rounded-[4px] shrink-0" />;
}

// ── 1b. Is this you? ───────────────────────────────────────────────────────────

function DetailsStep({ country, doc, scan, initial, error, onRescan, onElsewhere, onDone }: {
  country: Country; doc: IdDocument; scan: ScanCarry; initial: Identity; error: string | null;
  onRescan: () => void; onElsewhere: () => void; onDone: (id: Identity) => Promise<void>;
}) {
  const [id, setId] = useState<Identity>(initial);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const age = ageFrom(id.dateOfBirth);
  const scanned = !!scan.number || !!scan.preview;
  const err = {
    firstName: !id.firstName.trim() ? "Enter your first name" : undefined,
    lastName: !id.lastName.trim() ? "Enter your last name" : undefined,
    dateOfBirth: !id.dateOfBirth || age === null ? "Enter your date of birth"
      : age < country.minAge ? `You must be ${country.minAge} or older to use Ficium.` : undefined,
  };
  const valid = !err.firstName && !err.lastName && !err.dateOfBirth;

  return (
    <form className="flex-1 flex flex-col" noValidate onSubmit={async (e) => {
      e.preventDefault(); setTried(true);
      if (!valid || busy) return;
      setBusy(true); await onDone(id); setBusy(false);
    }}>
      <Heading title={scanned ? "Is this you?" : "Your details"}
        sub={scanned ? "Read from your card. Fix anything we got wrong." : `As they appear on your ${doc.label}.`} />
      <div className="flex flex-col gap-3.5">
        {scanned && (
          <div className="flex items-center gap-3 bg-surface rounded-2xl p-3">
            {scan.preview
              ? <img src={scan.preview} alt="" className="w-16 h-10 rounded-md object-cover" />
              : <span className="w-16 h-10 rounded-md bg-line" />}
            <div className="flex-1 min-w-0">
              <div className="text-[13px] text-fg-muted">{doc.label} number</div>
              <div className="text-base font-semibold tracking-[0.04em] truncate">{scan.number ? doc.mask(scan.number) : "Not read"}</div>
            </div>
            <button type="button" onClick={onRescan} className="text-sm font-semibold text-primary px-1 py-2.5">Rescan</button>
          </div>
        )}

        <div className="flex items-center gap-3 border-[1.5px] border-fg/10 rounded-[14px] px-3.5 py-2.5">
          <Flag country={country} />
          <span className="flex-1 text-[15px]">I live in <b>{country.name}</b></span>
          <button type="button" onClick={onElsewhere} className="text-sm font-semibold text-primary py-2">Not me</button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="su-first">First name</Label>
            <Input id="su-first" autoComplete="given-name" value={id.firstName} invalid={tried && !!err.firstName}
              onChange={(e) => setId({ ...id, firstName: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="su-last">Last name</Label>
            <Input id="su-last" autoComplete="family-name" value={id.lastName} invalid={tried && !!err.lastName}
              onChange={(e) => setId({ ...id, lastName: e.target.value })} />
          </div>
        </div>
        {tried && (err.firstName || err.lastName) && <p role="alert" className="text-[13px] text-danger-strong -mt-1.5 m-0">{err.firstName ?? err.lastName}</p>}

        <div>
          <div className="flex items-baseline justify-between">
            <Label htmlFor="su-dob">Date of birth</Label>
            {age !== null && <span className="text-[13px] text-fg-muted">{age} years old</span>}
          </div>
          <Input id="su-dob" type="date" autoComplete="bday" max={today} value={id.dateOfBirth}
            invalid={tried && !!err.dateOfBirth}
            className={id.dobUnsure && !(tried && err.dateOfBirth) ? "border-warning ring-4 ring-warning/15" : ""}
            onChange={(e) => setId({ ...id, dateOfBirth: e.target.value, dobUnsure: false })} />
          {tried && err.dateOfBirth
            ? <p role="alert" className="text-[13px] text-danger-strong mt-1.5 m-0">{err.dateOfBirth}</p>
            : id.dobUnsure && scanned && <p className="flex items-center gap-1.5 text-[13px] text-warning-strong mt-1.5 m-0"><AlertCircle size={15} /> Hard to read on the card. Please check it.</p>}
        </div>
        {error && <p role="alert" className="text-[13px] text-danger-strong bg-danger-soft border border-danger-line rounded-xl px-3.5 py-3 m-0">{error}</p>}
      </div>
      <Actions>
        <Button type="submit" size="lg" fullWidth loading={busy} rightIcon={!busy && <ArrowRight size={18} />}>{scanned ? "Yes, that’s me" : "Continue"}</Button>
      </Actions>
    </form>
  );
}

// ── 2. Mobile number ───────────────────────────────────────────────────────────

function ChannelChips({ country, value, onChange }: { country: Country; value: CodeChannel; onChange: (c: CodeChannel) => void }) {
  const items: { id: CodeChannel; label: string; icon: ReactNode }[] = [];
  if (country.channels.sms) items.push({ id: "sms", label: "SMS", icon: <MessageSquare size={18} /> });
  if (country.channels.whatsapp) items.push({ id: "whatsapp", label: "WhatsApp", icon: <MessageCircle size={18} /> });
  if (items.length < 2) return null;
  return (
    <fieldset className="border-0 p-0 m-0 flex flex-col gap-2">
      <legend className="text-[13px] font-semibold mb-2">Send my code by</legend>
      <div className="flex gap-2">
        {items.map((c) => (
          <button key={c.id} type="button" aria-pressed={value === c.id} onClick={() => onChange(c.id)}
            className={["flex-1 h-[52px] rounded-[14px] flex items-center justify-center gap-2 text-sm font-semibold",
              value === c.id ? "border-2 border-primary bg-primary/6 text-primary" : "border-[1.5px] border-fg/12 bg-white text-fg"].join(" ")}>
            {c.icon}{c.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function MobileStep({ country, phone, channel: channel0, onSent }: {
  country: Country; phone: string; channel: CodeChannel;
  onSent: (phone: string, channel: CodeChannel) => void;
}) {
  const [value, setValue] = useState(country.mobile.group(localDigits(country, phone)));
  const [channel, setChannel] = useState<CodeChannel>(country.channels.sms ? channel0 : "whatsapp");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e164 = toE164(country, value);

  return (
    <form className="flex-1 flex flex-col" noValidate onSubmit={async (e) => {
      e.preventDefault(); setTried(true);
      if (!e164 || busy) return;
      setBusy(true); setError(null);
      const r = await sendSignupCode(e164, channel);
      setBusy(false);
      if (r.ok) onSent(e164, channel); else setError(r.message);
    }}>
      <Heading title="Your mobile number" sub="You’ll use it to sign in. We’ll send a code to check it’s yours." />
      <div className="flex flex-col gap-5">
        <div>
          <Label htmlFor="su-mobile">Mobile</Label>
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-base text-fg-muted pointer-events-none">{country.dial}</span>
            <Input id="su-mobile" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder={country.mobile.placeholder}
              className="pl-[64px]" value={value} invalid={tried && !e164}
              onChange={(e) => setValue(country.mobile.group(localDigits(country, e.target.value).slice(0, 8)))} />
          </div>
          {tried && !e164 && <p role="alert" className="text-[13px] text-danger-strong mt-1.5 m-0">Enter a {country.name} mobile number ({country.mobile.hint}).</p>}
        </div>
        <ChannelChips country={country} value={channel} onChange={setChannel} />
        {error && <p role="alert" className="text-[13px] text-danger-strong bg-danger-soft border border-danger-line rounded-xl px-3.5 py-3 m-0">{error}</p>}
      </div>
      <Actions>
        <Button type="submit" size="lg" fullWidth loading={busy} rightIcon={!busy && <ArrowRight size={18} />}>
          {channel === "whatsapp" ? "Send code by WhatsApp" : "Text me a code"}
        </Button>
      </Actions>
    </form>
  );
}

// ── 3. Code ────────────────────────────────────────────────────────────────────

const RESEND_AFTER_S = 45;

function CodeStep({ country, phone, channel, onChannel, onVerified, onWrongNumber }: {
  country: Country; phone: string; channel: CodeChannel;
  onChannel: (c: CodeChannel) => void; onVerified: (existing: boolean) => Promise<void>; onWrongNumber: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [wait, setWait] = useState(RESEND_AFTER_S);
  const tried = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = `${country.dial} ${country.mobile.group(localDigits(country, phone))}`;

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const verify = async (value: string) => {
    if (busy || tried.current === value) return;
    tried.current = value;
    setBusy(true); setError(null); setInfo(null);
    const r = await verifyPhoneCode(phone, value);
    if (r.ok) await onVerified(r.existing); else setError(r.message);
    setBusy(false);
  };

  const send = async (c: CodeChannel) => {
    setError(null); setInfo(null);
    const r = await sendSignupCode(phone, c);
    if (r.ok) { onChannel(c); setInfo(c === "whatsapp" ? "Code sent by WhatsApp." : "New code sent."); setWait(RESEND_AFTER_S); tried.current = null; }
    else setError(r.message);
  };

  const other: CodeChannel | null = channel === "sms" && country.channels.whatsapp ? "whatsapp" : channel === "whatsapp" && country.channels.sms ? "sms" : null;

  return (
    <div className="flex-1 flex flex-col">
      <Heading title="Enter the 6-digit code" sub={`Sent by ${channel === "whatsapp" ? "WhatsApp" : "SMS"} to ${shown}.`} />
      {/* Six boxes drawn over one real input, so paste and SMS autofill work. */}
      <div className="relative">
        <input ref={inputRef} id="su-code" aria-label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
          value={code} aria-invalid={!!error}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, "").slice(0, 6);
            setCode(v); setError(null);
            if (v.length === 6) void verify(v);
          }}
          className="absolute inset-0 w-full h-full opacity-0 text-transparent caret-transparent" />
        <div className="grid grid-cols-6 gap-2 pointer-events-none" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => {
            const active = i === Math.min(code.length, 5) && !busy;
            return (
              <div key={i} className={["h-[60px] rounded-[14px] bg-white grid place-items-center font-display text-[26px] font-bold",
                error ? "border-[1.5px] border-danger" : active ? "border-[1.5px] border-primary ring-4 ring-primary/12" : "border-[1.5px] border-fg/12"].join(" ")}>
                {code[i] ?? ""}
              </div>
            );
          })}
        </div>
      </div>
      <p className="text-sm text-fg-muted mt-5 m-0">{busy ? "Checking…" : "The code fills in by itself when the message arrives."}</p>
      {error && <p role="alert" className="text-[13px] text-danger-strong mt-3 m-0">{error}</p>}
      {info && <p role="status" className="text-[13px] text-success-strong mt-3 m-0">{info}</p>}
      <div className="flex justify-between text-[15px] font-semibold mt-3">
        <button type="button" onClick={onWrongNumber} className="text-fg-muted py-2.5">Wrong number?</button>
        <button type="button" disabled={wait > 0} onClick={() => void send(channel)} className="text-primary py-2.5 disabled:text-fg-muted">
          {wait > 0 ? `Resend in 0:${String(wait).padStart(2, "0")}` : "Resend code"}
        </button>
      </div>
      {other && (
        <button type="button" onClick={() => void send(other)}
          className="mt-4 h-[52px] rounded-pill border-[1.5px] border-fg/12 bg-white flex items-center justify-center gap-2 text-[15px] font-semibold">
          <MessageCircle size={18} className="text-success" /> Send it by {other === "whatsapp" ? "WhatsApp" : "SMS"} instead
        </button>
      )}
    </div>
  );
}

// ── 4. Password + optional email ───────────────────────────────────────────────

function SecureStep({ country, phone, onDone }: { country: Country; phone: string; onDone: () => void }) {
  const min = usePasswordMin();
  const display = `${country.dial} ${country.mobile.group(localDigits(country, phone))}`;
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [email, setEmail] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const longEnough = password.length >= min;
  const notEasy = password.length > 0 && !/^(.)\1+$/.test(password)
    && !/^(0123456789|1234567890|password|qwerty|azerty)/i.test(password) && !password.includes(phone.slice(-8));
  const emailOk = !email.trim() || emailSchema.safeParse(email).success;
  const valid = longEnough && notEasy && emailOk;
  const rule = (ok: boolean, text: string) => (
    <span className={["flex items-center gap-1.5 text-[13px]", ok ? "text-success-strong" : "text-fg-muted"].join(" ")}>
      {ok ? <Check size={14} /> : <span className="w-3.5 h-3.5 rounded-full border-[1.5px] border-current" />}{text}
    </span>
  );

  return (
    <form className="flex-1 flex flex-col" noValidate onSubmit={async (e) => {
      e.preventDefault(); setTried(true);
      if (!valid || busy) return;
      setBusy(true); setError(null);
      const r = await finishSignup(password, email.trim().toLowerCase() || undefined);
      setBusy(false);
      if (r.ok) onDone(); else setError(r.message);
    }}>
      <Heading title="Secure your account" sub="For signing in on the website or a new phone." />
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3 bg-surface rounded-2xl px-4 py-3.5">
          <Smartphone size={20} className="text-primary" />
          <span><span className="block text-[13px] text-fg-muted">You sign in with</span><span className="block text-base font-semibold">{display}</span></span>
        </div>
        <div>
          <Label htmlFor="su-password">Password</Label>
          <div className="relative">
            <Input id="su-password" type={show ? "text" : "password"} autoComplete="new-password" className="pr-12"
              value={password} invalid={tried && !(longEnough && notEasy)} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 grid place-items-center text-fg-muted">
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">{rule(longEnough, `${min}+ characters`)}{rule(notEasy, "Not easy to guess")}</div>
        </div>
        <div>
          <Label htmlFor="su-email">Email <span className="font-medium text-fg-muted">(optional)</span></Label>
          <div className="relative">
            <Input id="su-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
              placeholder="you@example.com" className="pr-11" value={email} invalid={tried && !emailOk}
              onChange={(e) => setEmail(e.target.value)} />
            <Mail size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
          </div>
          <p className={["text-[13px] mt-1.5 m-0", tried && !emailOk ? "text-danger-strong" : "text-fg-muted"].join(" ")}>
            {tried && !emailOk ? "That email doesn’t look right." : "For statements and getting back in if you lose your phone."}
          </p>
        </div>
        {error && <p role="alert" className="text-[13px] text-danger-strong bg-danger-soft border border-danger-line rounded-xl px-3.5 py-3 m-0">{error}</p>}
      </div>
      <Actions>
        <p className="text-center text-[13px] leading-normal text-fg-muted m-0">
          By continuing you agree to the <Link to="/terms" className="text-primary">Terms of Use</Link> and{" "}
          <Link to="/privacy" className="text-primary">Privacy Notice</Link>.
        </p>
        <Button type="submit" size="lg" fullWidth loading={busy} rightIcon={!busy && <ArrowRight size={18} />}>Create account</Button>
      </Actions>
    </form>
  );
}

// ── Other outcomes ─────────────────────────────────────────────────────────────

function CenteredIcon({ children }: { children: ReactNode }) {
  return <div className="w-16 h-16 rounded-[20px] bg-primary/8 text-primary grid place-items-center mb-4">{children}</div>;
}

function ElsewhereStep({ country, onBack }: { country: Country; onBack: () => void }) {
  return (
    <div className="flex-1 flex flex-col">
      <div className="flex-1 flex flex-col justify-center">
        <CenteredIcon><Bell size={30} /></CenteredIcon>
        <Heading title={`Ficium is in ${country.name} for now`} sub="We’re opening more countries. Check back soon." />
      </div>
      <Actions><Button size="lg" variant="secondary" fullWidth onClick={onBack}>I do live in {country.name}</Button></Actions>
    </div>
  );
}

function RegisteredStep({ name, onSignIn, onNotMine }: { name: string; onSignIn: () => void; onNotMine: () => void }) {
  const first = useMemo(() => name.trim().split(/\s+/)[0] ?? "", [name]);
  return (
    <div className="flex-1 flex flex-col">
      <div className="flex-1 flex flex-col justify-center">
        <CenteredIcon><User size={30} /></CenteredIcon>
        <Heading title={first ? `Welcome back, ${first}` : "Welcome back"} sub="This number already has a Ficium account. Sign in instead: your details are safe." />
      </div>
      <Actions>
        <Button size="lg" fullWidth onClick={onSignIn} rightIcon={<ArrowRight size={18} />}>Sign in</Button>
        <Button size="lg" variant="secondary" fullWidth onClick={onNotMine}>This isn’t my account</Button>
      </Actions>
    </div>
  );
}
