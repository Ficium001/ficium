import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, ArrowRight, Mail } from "lucide-react";
import { supabase } from "../../../shared/lib/supabase";
import { Button, Card, Field, Input } from "../../../shared/ui";
import { publicUrl } from "@/shared/platform";
import { credentialsFor, sendResetCode, startPasswordReset, type PasswordReset } from "@/shared/lib/auth";
import { usePasswordMin } from "@/shared/settings/passwordMin";

const schema = z.object({
  identifier: z.string().trim().refine((v) => {
    const c = credentialsFor(v);
    return !!c && (!("email" in c) || z.string().email().safeParse(c.email).success);
  }, "Enter your mobile number (8 digits) or email address"),
});

type FormData = z.infer<typeof schema>;

export default function ForgotPassword() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resetPhone, setResetPhone] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    mode: "onTouched",
  });

  const onSubmit = async (data: FormData) => {
    setSubmitError(null);
    const id = credentialsFor(data.identifier);
    if (!id) return;
    if ("phone" in id) {
      const r = await sendResetCode(id.phone);
      if (r.ok) setResetPhone(id.phone); else setSubmitError(r.message);
      return;
    }

    // Tell Supabase to email a recovery link.
    // Important: redirectTo controls where the email's link lands the user.
    // It MUST be on our allowed redirect URLs (which we already set in Supabase
    // when we configured auth: ficium.net/** and the codespace preview).
    // publicUrl() keeps this an https link in the native app, which the OS
    // routes back into the app as a universal / App Link.
    const redirectTo = publicUrl("/auth/reset-password");

    const { error } = await supabase.auth.resetPasswordForEmail(id.email, {
      redirectTo,
    });

    if (error) {
      setSubmitError(error.message);
      return;
    }

    // Show confirmation. We deliberately show the same success message even if
    // the email isn't registered — preventing user enumeration.
    setSentTo(id.email);
  };

  if (resetPhone) return <NewPasswordByCode phone={resetPhone} onBack={() => setResetPhone(null)} />;

  // ---- After-submit success view ----
  if (sentTo) {
    return (
      <div className="min-h-screen bg-paper px-5 py-8 sm:px-6 sm:py-10 flex items-center justify-center">
        <div className="mx-auto w-full max-w-[440px] text-center">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-ficium/10 text-ficium grid place-items-center mb-6">
            <Mail size={28} />
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold mb-3">
            Check your email
          </h1>
          <p className="text-sm sm:text-base text-muted leading-relaxed mb-2">
            If an account exists for <span className="font-semibold text-ink">{sentTo}</span>,
            we've sent a password reset link.
          </p>
          <p className="text-sm text-muted leading-relaxed mb-8">
            The link expires in 1 hour. Check spam if you don't see it.
          </p>
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-sm text-ficium font-semibold no-underline hover:underline"
          >
            <ArrowLeft size={14} /> Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  // ---- Form ----
  return (
    <div className="min-h-screen bg-paper px-5 py-8 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-[440px]">
        <Link
          to="/login"
          className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink transition-colors mb-6 sm:mb-8"
        >
          <ArrowLeft size={16} /> Back to sign in
        </Link>

        <h1 className="font-display text-3xl sm:text-4xl md:text-5xl font-bold mt-4">
          Forgot your password?
        </h1>
        <p className="text-sm sm:text-base text-muted mt-2 mb-8 sm:mb-10">
          Enter your mobile number and we'll text you a code, or your email for a reset link.
        </p>

        <Card>
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
            <Field label="Mobile number or email" htmlFor="identifier" error={errors.identifier?.message}>
              <Input
                id="identifier"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                invalid={!!errors.identifier}
                {...register("identifier")}
              />
            </Field>

            {submitError && (
              <div
                role="alert"
                className="px-3.5 py-3 bg-danger-soft border border-danger-line text-danger-strong rounded-xl text-[13px]"
              >
                {submitError}
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              loading={isSubmitting}
              rightIcon={!isSubmitting && <ArrowRight size={18} />}
              fullWidth
              className="mt-2"
            >
              Continue
            </Button>
          </form>
        </Card>

        <p className="text-center mt-6 sm:mt-8 text-sm text-muted">
          Remembered it?{" "}
          <Link to="/login" className="text-ficium font-semibold no-underline hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

/** The code and the new password together: the code alone opens nothing. */
function NewPasswordByCode({ phone, onBack }: { phone: string; onBack: () => void }) {
  const navigate = useNavigate();
  const min = usePasswordMin();
  const [reset] = useState<PasswordReset>(() => startPasswordReset(phone));
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [codeUsed, setCodeUsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => reset.dispose(), [reset]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (code.length !== 6) { setError("Enter the 6-digit code from the text message."); return; }
    if (password.length < min) { setError(`Use at least ${min} characters for your password.`); return; }
    if (password !== confirm) { setError("The two passwords don't match."); return; }
    setBusy(true); setError(null);
    const r = await reset.submit(code, password);
    if (r.ok) { navigate("/dashboard", { replace: true }); return; }
    setBusy(false); setError(r.message); setCodeUsed(!!r.codeUsed);
  };

  return (
    <div className="min-h-screen bg-paper px-5 py-8 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-[440px]">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink transition-colors mb-6 sm:mb-8 py-2">
          <ArrowLeft size={16} /> Use another number or get a new code
        </button>
        <h1 className="font-display text-3xl sm:text-4xl font-bold mt-4">Set a new password</h1>
        <p className="text-sm sm:text-base text-muted mt-2 mb-8">
          If {phone} has an account, we&apos;ve texted it a 6-digit code. Your other devices will be signed out.
        </p>
        <Card>
          <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-5">
            <Field label="Code" htmlFor="code">
              <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus disabled={codeUsed}
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
            </Field>
            <Field label="New password" htmlFor="new-password" hint={`At least ${min} characters`}>
              <Input id="new-password" type="password" autoComplete="new-password" maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label="Confirm password" htmlFor="confirm-password">
              <Input id="confirm-password" type="password" autoComplete="new-password" maxLength={72} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            {error && <div role="alert" className="px-3.5 py-3 bg-danger-soft border border-danger-line text-danger-strong rounded-xl text-[13px]">{error}</div>}
            <Button type="submit" size="lg" loading={busy} rightIcon={!busy && <ArrowRight size={18} />} fullWidth>Change password</Button>
          </form>
        </Card>
        <p className="text-center mt-6 text-sm text-muted">
          New to Ficium? <Link to="/register/individual" className="text-ficium font-semibold no-underline hover:underline">Create an account</Link>
        </p>
      </div>
    </div>
  );
}
