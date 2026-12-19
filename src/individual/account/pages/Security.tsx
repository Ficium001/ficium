/**
 * Security & privacy: change password, sign out other devices, and links to
 * the activity log, the privacy notice and closing the account.
 *
 * Changing the password proves the current one first (and, in the phone app,
 * Face ID / fingerprint), then ends every other session: whoever might have
 * known the old password is signed out everywhere else.
 */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ChevronRight, History, KeyRound, LogOut, ShieldCheck, Smartphone, FileText, UserX } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { supabase } from "@/shared/lib/supabase";
import { PageShell, Button, Field, Input } from "@/shared/ui";
import { confirmSensitiveAction, isNativeApp } from "@/shared/platform";
import { reauthenticate } from "../api/account";
import { checkNewPassword } from "../lib/passwordRules";
import { usePasswordMin } from "@/shared/settings/passwordMin";

export default function Security() {
  return (
    <PageShell>
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-8 space-y-4">
        <Link to="/profile" className="inline-flex items-center gap-1.5 text-[13px] text-muted no-underline hover:text-ink">
          <ArrowLeft size={14} /> Profile
        </Link>
        <h1 className="font-display text-[26px] font-bold text-ink">Security &amp; privacy</h1>

        <ChangePassword />
        <OtherDevices />

        <div className="bg-surface border border-line rounded-2xl overflow-hidden divide-y divide-line">
          {isNativeApp() && (
            <div className="flex items-center gap-4 px-5 py-4">
              <Icon><Smartphone size={16} /></Icon>
              <div className="flex-1">
                <p className="text-[14px] font-semibold text-ink">App lock</p>
                <p className="text-[12px] text-muted mt-0.5">The app locks after 15 minutes without use and opens with Face ID, fingerprint or your phone passcode.</p>
              </div>
            </div>
          )}
          <Row to="/activity" icon={<History size={16} />} title="Account activity" sub="Sign-ins and changes to your account" />
          <Row to="/privacy" icon={<FileText size={16} />} title="Privacy notice" sub="What we keep, why, and who sees it" />
          <Row to="/profile/close" icon={<UserX size={16} />} title="Close account" sub="Delete your account and data" />
        </div>
      </div>
    </PageShell>
  );
}

function ChangePassword() {
  const { user } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const minLength = usePasswordMin();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const signInId = user?.email || (user?.phone ? `+${user.phone}` : "");
    if (!signInId || busy) return;
    setError(null);
    setDone(false);
    const problem = checkNewPassword(current, next, confirm, signInId, minLength);
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      if (!(await confirmSensitiveAction("Confirm changing your password"))) {
        setError("Not confirmed. Your password was not changed.");
        return;
      }
      if (!(await reauthenticate(signInId, current))) {
        setError("Your current password isn't right. Nothing was changed.");
        return;
      }
      const { error: err } = await supabase.auth.updateUser({ password: next });
      if (err) {
        setError(friendly(err.message));
        return;
      }
      // Anyone who knew the old password is signed out everywhere else.
      await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
      setCurrent(""); setNext(""); setConfirm("");
      setDone(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="bg-surface border border-line rounded-2xl p-5 space-y-4" noValidate>
      <div className="flex items-center gap-3">
        <Icon><KeyRound size={16} /></Icon>
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Change password</h2>
          <p className="text-[12px] text-muted">You'll stay signed in here; other devices are signed out.</p>
        </div>
      </div>
      <Field label="Current password" htmlFor="currentPassword">
        <Input id="currentPassword" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </Field>
      <Field label="New password" htmlFor="newPassword" hint={`At least ${minLength} characters. A short sentence is easy to remember and hard to guess.`}>
        <Input id="newPassword" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      <Field label="Confirm new password" htmlFor="confirmNewPassword">
        <Input id="confirmNewPassword" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-[13px] text-danger-strong">{error}</p>}
      {done && <p role="status" className="text-[13px] text-ink flex items-center gap-1.5"><ShieldCheck size={14} className="text-ficium" /> Password changed. Other devices have been signed out.</p>}
      <Button type="submit" disabled={busy || !current || !next || !confirm}>{busy ? "Saving…" : "Change password"}</Button>
    </form>
  );
}

function OtherDevices() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function signOutOthers() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await supabase.auth.signOut({ scope: "others" });
      setMsg(error
        ? { ok: false, text: "Couldn't sign out other devices. Please try again." }
        : { ok: true, text: "Every other device and browser has been signed out." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bg-surface border border-line rounded-2xl p-5 space-y-3">
      <div className="flex items-center gap-3">
        <Icon><LogOut size={16} /></Icon>
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Signed-in devices</h2>
          <p className="text-[12px] text-muted">Lost a phone, or signed in somewhere you don't trust? Sign out everywhere except here.</p>
        </div>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-[13px] ${msg.ok ? "text-ink" : "text-danger-strong"}`}>{msg.text}</p>}
      <Button type="button" variant="secondary" onClick={signOutOthers} disabled={busy}>
        {busy ? "Signing out…" : "Sign out other devices"}
      </Button>
    </div>
  );
}

function Row({ to, icon, title, sub }: { to: string; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <Link to={to} className="flex items-center gap-4 px-5 py-4 hover:bg-line/30 transition-colors no-underline group">
      <Icon>{icon}</Icon>
      <div className="flex-1">
        <p className="text-[14px] font-semibold text-ink">{title}</p>
        <p className="text-[12px] text-muted mt-0.5">{sub}</p>
      </div>
      <ChevronRight size={15} className="text-muted/40 group-hover:text-ink transition-colors" />
    </Link>
  );
}

function Icon({ children }: { children: React.ReactNode }) {
  return <div className="w-9 h-9 rounded-xl bg-ink/5 flex items-center justify-center shrink-0 text-muted">{children}</div>;
}

/** Supabase's messages, in plain words. */
function friendly(message: string): string {
  if (/same.*password|different from the old/i.test(message)) return "Choose a password you haven't used here before.";
  if (/weak|pwned|leaked|known/i.test(message)) return "That password has appeared in a data breach. Please choose another.";
  if (/reauth|nonce|recent/i.test(message)) return "Please sign in again, then change your password.";
  return "Couldn't change your password. Please try again.";
}
