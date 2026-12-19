import { useState, useEffect } from "react";
import { FiciumLogo } from "@/shared/ui/FiciumLogo";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, Eye, EyeOff, Shield, Zap, Globe } from "lucide-react";
import { signIn, credentialsFor } from "../../../shared/lib/auth";
import { Button, Field } from "../../../shared/ui";
import { GradText } from "@/shared/ui/dashboard";

// Drifting background blade — same motif as the dashboard hero.
function Blade({ className, both = true }: { className: string; both?: boolean }) {
  return (
    <svg viewBox="0 0 310 153"
      className={`absolute opacity-50 blur-[2px] motion-safe:animate-drift will-change-transform pointer-events-none ${className}`}
      aria-hidden>
      <defs>
        <linearGradient id="loginBladeB" x1="85" y1="79" x2="266" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--color-brand-1)" }} /><stop offset="0.5" style={{ stopColor: "var(--color-brand-2)" }} /><stop offset="1" style={{ stopColor: "var(--color-brand-4)" }} />
        </linearGradient>
        <linearGradient id="loginBladeP" x1="85" y1="141" x2="238" y2="91" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--color-brand-deep)" }} /><stop offset="1" style={{ stopColor: "var(--color-brand-3)" }} />
        </linearGradient>
      </defs>
      {both && <path d="M 121.78,31.83 Q 131,20 146,20 L 251,20 Q 266,20 257.28,32.21 L 244.72,49.79 Q 236,62 221.09,63.68 L 99.91,77.32 Q 85,79 94.22,67.17 Z" fill="url(#loginBladeB)" />}
      <path d="M 108.10,103.75 Q 116,91 131,91 L 223,91 Q 238,91 230.12,103.77 L 216.88,125.23 Q 209,138 194,138.36 L 100,140.64 Q 85,141 92.90,128.25 Z" fill="url(#loginBladeP)" />
    </svg>
  );
}

const schema = z.object({
  // The mobile number is the sign-in ID; older accounts can still use email.
  email: z.string().trim().refine((v) => credentialsFor(v) !== null, "Enter your mobile number (8 digits) or email address"),
  password: z.string().min(1, "Password is required"),
  rememberMe: z.boolean().optional(),
});

type FormData = z.infer<typeof schema>;

/* Shared input class — bypasses the Input wrapper to guarantee all attrs reach the DOM */
const inputCls = (invalid: boolean) =>
  [
    "w-full rounded-xl border px-4 py-3.5 text-[16px] outline-hidden transition-all",
    "bg-white text-ink placeholder:text-ink/30",
    invalid
      ? "border-danger-bright focus:ring-2 focus:ring-danger-line"
      : "border-ink/12 focus:border-ficium focus:ring-2 focus:ring-ficium/20",
  ].join(" ");

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const from = (location.state as { from?: string } | null)?.from || "/dashboard";
  const accountClosed = (location.state as { accountClosed?: boolean } | null)?.accountClosed === true;

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    mode: "onTouched",
    defaultValues: { email: "", password: "", rememberMe: false },
  });

  useEffect(() => {
    const remembered = localStorage.getItem("ficium_remembered_email");
    if (remembered) {
      setValue("email", remembered.trim());
      setValue("rememberMe", true);
    }
  }, [setValue]);

  const onSubmit = async (data: FormData) => {
    setSubmitError(null);
    const result = await signIn(data.email.trim(), data.password, data.rememberMe ?? false);
    if (!result.ok) {
      // Surface the real failure reason (network/CORS vs actually wrong
      // credentials) instead of always claiming "incorrect email or
      // password" — that was misleading users during connectivity issues.
      setSubmitError(result.error.message);
      return;
    }
    navigate(from, { replace: true });
  };

  return (
    <div className="min-h-screen flex overflow-hidden">

      {/* ── LEFT PANEL ── */}
      <div className="hidden lg:flex lg:w-[45%] xl:w-[40%] flex-col relative overflow-hidden text-white">
        <div className="absolute inset-0" style={{ background: "radial-gradient(120% 160% at 8% 0%, var(--color-night-2) 0%, var(--color-fg) 55%)" }} />
        <Blade className="w-[420px] -top-20 -right-16 [animation-delay:-2s]" />
        <Blade className="w-[320px] bottom-[12%] -right-10 [animation-duration:18s]" both={false} />
        <div className="relative z-10 flex flex-col h-full p-10 xl:p-14">
          <Link to="/" className="no-underline mb-auto">
            <FiciumLogo heightPx={22} withWordmark wordmarkClassName="text-[20px] text-white" />
          </Link>
          <div className="py-16">
            <div className="text-[11px] font-bold tracking-[0.15em] uppercase text-primary-line/80 mb-5">
              The reverse-banking marketplace
            </div>
            <h2 className="font-display text-5xl xl:text-6xl font-bold tracking-display leading-[1.08] mb-6">
              Banks compete.<br /><GradText>You choose.</GradText>
            </h2>
            <p className="text-[var(--color-on-night-muted)] text-[17px] leading-relaxed max-w-[320px]">
              Post what you need once. Banks across Mauritius bid against each other with their best offer.
            </p>
            <div className="flex flex-col gap-4 mt-12">
              {[
                { icon: Shield, text: "Bank-grade security" },
                { icon: Zap, text: "Bids in as little as 24 hours" },
                { icon: Globe, text: "All major Mauritian banks" },
              ].map((item) => (
                <div key={item.text} className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg grid place-items-center shrink-0"
                       style={{ background: "linear-gradient(135deg,color-mix(in srgb, var(--color-brand-cta-1) 16%, transparent),color-mix(in srgb, var(--color-brand-cta-2) 16%, transparent))" }}>
                    <item.icon size={17} className="text-white/80" />
                  </div>
                  <span className="text-[15px] text-[var(--color-on-night-faint)]">{item.text}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="text-xs text-white/25">© {new Date().getFullYear()} Ficium · Mauritius</div>
        </div>
      </div>

      {/* ── RIGHT PANEL ── */}
      <div className="flex-1 flex flex-col min-h-screen relative bg-paper">

        {/* Mobile dark bg */}
        <div className="absolute inset-0 lg:hidden" style={{ background: "radial-gradient(120% 160% at 8% 0%, var(--color-night-2) 0%, var(--color-fg) 55%)" }} />
        

        <div className="relative z-10 flex flex-col h-full">

          {/* Mobile top nav */}
          <div className="flex lg:hidden items-center justify-between px-5 py-5">
            <Link to="/" className="no-underline">
              <FiciumLogo heightPx={20} withWordmark wordmarkClassName="text-base text-white" />
            </Link>
            <Link to="/register" className="text-sm text-white/60 font-semibold no-underline">Register →</Link>
          </div>

          {/* Desktop top bar */}
          <div className="hidden lg:flex items-center justify-end px-8 xl:px-12 py-6 border-b border-ink/6">
            <div className="text-[15px] text-muted">
              New to Ficium?{" "}
              <Link to="/register" className="text-ficium font-semibold no-underline hover:underline">
                Create account
              </Link>
            </div>
          </div>

          {/* Form area */}
          <div className="flex-1 flex items-center justify-center px-5 py-8 lg:px-12 xl:px-20">
            <div className="w-full max-w-[400px]">

              <div className="mb-10">
                <h1 className="font-display text-4xl lg:text-5xl font-bold">
                  <span className="hidden lg:block text-ink">Welcome back</span>
                  <span className="lg:hidden text-white">Welcome back</span>
                </h1>
                <p className="text-[16px] mt-2">
                  <span className="hidden lg:block text-muted">Sign in to your Ficium account</span>
                  <span className="lg:hidden text-white/50">Sign in to your Ficium account</span>
                </p>
              </div>

              {accountClosed && (
                <div role="status" className="mb-6 px-4 py-3.5 rounded-xl border bg-white border-line text-ink text-[14px]">
                  Your Ficium account is closed and you've been signed out everywhere.
                </div>
              )}

              {/* Single form instance — styled differently via inner className */}
              <LoginForm
                register={register}
                handleSubmit={handleSubmit}
                onSubmit={onSubmit}
                errors={errors}
                isSubmitting={isSubmitting}
                submitError={submitError}
              />

              <p className="lg:hidden text-center text-[15px] text-white/50 mt-5">
                New to Ficium?{" "}
                <Link to="/register" className="text-white font-semibold no-underline">
                  Create an account
                </Link>
              </p>

            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   LOGIN FORM
   — Uses raw <input> elements instead of the shared Input
     wrapper so every HTML attribute is guaranteed to reach
     the DOM node (the wrapper may not forward unknown attrs).
   ============================================================ */

// Props are a passthrough of react-hook-form's useForm() bundle; typing the
// full shape here adds noise without safety. Matches the api/chat.ts convention.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function LoginForm({ register, handleSubmit, onSubmit, errors, isSubmitting, submitError }: any) {
  const [showPassword, setShowPassword] = useState(false);

  const { ref: emailRef, ...emailRest } = register("email");
  const { ref: passwordRef, ...passwordRest } = register("password");

  return (
    <div className="lg:hidden-wrapper">
      {/* Glass card on mobile, plain on desktop */}
      <div className="bg-white/97 backdrop-blur-2xl rounded-3xl shadow-2xl p-6 mb-5 lg:bg-transparent lg:backdrop-blur-none lg:rounded-none lg:shadow-none lg:p-0 lg:mb-0">
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">

      {/* ── EMAIL ── */}
      <Field label="Mobile number or email" htmlFor="email" error={errors.email?.message}>
        <input
          id="email"
          ref={emailRef}
          {...emailRest}
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          autoFocus
          spellCheck={false}
          className={inputCls(!!errors.email)}
          placeholder="5712 3456"
        />
      </Field>

      {/* ── PASSWORD ── */}
      <Field
        label="Password"
        htmlFor="password"
        error={errors.password?.message}
        rightLabel={
          <Link to="/forgot-password" className="text-[13px] text-ficium font-semibold no-underline hover:underline">
            Forgot password?
          </Link>
        }
      >
        <div className="relative">
          <input
            id="password"
            ref={passwordRef}
            {...passwordRest}
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={inputCls(!!errors.password)}
            placeholder="••••••••"
            style={{ paddingRight: "2.75rem" }}
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/40 hover:text-ink transition-colors"
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </Field>

      {/* ── REMEMBER ME ── */}
      <label className="flex items-center gap-2.5 cursor-pointer select-none">
        <input type="checkbox" {...register("rememberMe")} className="w-4 h-4 accent-ficium rounded-sm" />
        <span className="text-[14px] text-ink/70">Remember me</span>
      </label>

      {/* ── ERROR ── */}
      {submitError && (
        <div role="alert" className="px-4 py-3.5 bg-danger-soft border border-danger-line text-danger-strong rounded-xl text-[14px]">
          {submitError}
        </div>
      )}

      {/* ── SUBMIT ── */}
      <Button
        type="submit"
        size="lg"
        loading={isSubmitting}
        rightIcon={!isSubmitting && <ArrowRight size={18} />}
        fullWidth
        className="mt-1"
      >
        Sign in
      </Button>
      </form>
      </div>
    </div>
  );
}
