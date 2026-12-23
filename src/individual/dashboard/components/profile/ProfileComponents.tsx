import { useState }          from "react";
import { useQueryClient }     from "@tanstack/react-query";
import { Edit3, X, AlertCircle, Eye, EyeOff, Save } from "lucide-react";
import { supabase , getCachedUser }           from "@/shared/lib/supabase";
import type { ProfileSummary } from "@/individual/dashboard/api/profile";

// ─────────────────────────────────────────────────────────────────────────────
// Layout primitives
// ─────────────────────────────────────────────────────────────────────────────

export function ProfileSection({
  title, icon, isEditing, onEdit, onClose, children,
}: {
  title: string; icon: React.ReactNode; isEditing: boolean;
  /** Left out when the section cannot be edited. */
  onEdit?: () => void; onClose: () => void; children: React.ReactNode;
}) {
  return (
    <div className={[
      "mb-4 bg-white rounded-3xl border overflow-hidden transition-all shadow-card",
      isEditing ? "border-ficium/25" : "border-line",
    ].join(" ")}>
      <div className="flex items-center justify-between px-6 py-4 border-b border-line">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-ficium/8 text-ficium grid place-items-center">{icon}</div>
          <span className="font-display text-[16px] font-bold text-ink">{title}</span>
        </div>
        {isEditing ? (
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-line/60 grid place-items-center hover:bg-line transition-colors">
            <X size={14} className="text-muted" />
          </button>
        ) : onEdit && (
          <button onClick={onEdit} className="text-[12px] font-bold text-ficium hover:underline flex items-center gap-1.5">
            <Edit3 size={12} /> Edit
          </button>
        )}
      </div>
      <div className="px-6 py-5">{children}</div>
    </div>
  );
}

export function InfoRow({ icon, label, value, sensitive, hidden, onToggle }: {
  icon: React.ReactNode; label: string; value: React.ReactNode;
  sensitive?: boolean; hidden?: boolean; onToggle?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 border-b border-line/50 last:border-0">
      <div className="flex items-center gap-3 shrink-0">
        <span className="text-muted/70">{icon}</span>
        <span className="text-[13px] text-muted font-medium">{label}</span>
      </div>
      <div className="flex items-center gap-2 text-right">
        <span className="text-[14px] font-semibold text-ink">{sensitive && hidden ? "••••••" : value}</span>
        {sensitive && onToggle && (
          <button onClick={onToggle} className="text-muted hover:text-ink transition-colors p-0.5">
            {hidden ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptySection({ message, cta, onCta }: { message: string; cta: string; onCta: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="flex items-center gap-2 text-[13px] text-muted">
        <AlertCircle size={14} className="shrink-0" /> {message}
      </div>
      <button onClick={onCta} className="text-[12px] font-bold text-ficium hover:underline shrink-0">{cta} →</button>
    </div>
  );
}

export function LoadingScreen() {
  return (
    <div className="min-h-screen bg-paper flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-[3px] border-ink/15 border-t-ficium animate-spin" />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Edit form shared primitives
// ─────────────────────────────────────────────────────────────────────────────

function EditField({ label, value, onChange, type = "text", readOnly }: {
  label: string; value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  type?: string; readOnly?: boolean;
}) {
  return (
    <div>
      <label className="text-[12px] font-semibold text-muted mb-1.5 block">{label}</label>
      <input
        type={type} value={value} onChange={onChange} readOnly={readOnly}
        className={[
          "w-full rounded-xl border px-3.5 py-3 text-[14px] text-ink outline-hidden transition-all",
          readOnly
            ? "bg-ink/3 border-ink/6 cursor-not-allowed text-muted"
            : "bg-white border-ink/12 focus:border-ficium focus:ring-2 focus:ring-ficium/15",
        ].join(" ")}
      />
    </div>
  );
}

function SaveBar({ onSave, onCancel, saving }: {
  onSave: () => void; onCancel: () => void; saving?: boolean;
}) {
  return (
    <div className="flex gap-2.5 pt-1">
      <button type="button" onClick={onCancel} disabled={saving}
        className="flex-1 py-3 rounded-xl border border-ink/10 text-[13px] font-bold text-muted hover:border-ink/25 transition-colors disabled:opacity-40">
        Cancel
      </button>
      <button type="button" onClick={onSave} disabled={saving}
        className="flex-1 py-3 rounded-xl bg-ficium text-white text-[13px] font-bold shadow-ficium hover:bg-ficium/90 transition-colors flex items-center justify-center gap-2 disabled:opacity-70">
        {saving
          ? <><div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" /> Saving…</>
          : <><Save size={13} /> Save changes</>
        }
      </button>
    </div>
  );
}

const COUNTRIES = ["Mauritius","Réunion","Madagascar","Seychelles","India","South Africa","France","United Kingdom","United States","Other"];

// ─────────────────────────────────────────────────────────────────────────────
// Edit forms — each owns its own local form state + save mutation
// ─────────────────────────────────────────────────────────────────────────────

export function IdentityEditForm({ profile, onClose }: { profile: ProfileSummary | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    firstName: profile?.firstName ?? "",
    lastName:  profile?.fullName?.split(" ").slice(1).join(" ") ?? "",
    country:   profile?.country   ?? "Mauritius",
    phone:     "",
  });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSave = async () => {
    setSaving(true);
    const { data: { user } } = await getCachedUser();
    if (user) {
      // Write to public.clients (v2 schema) — the old public.users was dropped,
      // which is why this previously 404'd. Reads come from client_profile_view,
      // which is backed by clients.
      // full_name is a separate stored column (not derived), and it's what
      // the header / "Full name" row actually display — keep it in sync too.
      const fullName = `${form.firstName} ${form.lastName}`.trim();
      const { error } = await supabase.from("clients")
        .update({ first_name: form.firstName, last_name: form.lastName, full_name: fullName, country: form.country })
        .eq("id", user.id);
      if (error) { console.error("Profile update failed:", error.message); setSaving(false); return; }
    }
    await queryClient.invalidateQueries({ queryKey: ["profile"] });
    setSaving(false); onClose();
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <EditField label="First name" value={form.firstName} onChange={set("firstName")} />
        <EditField label="Last name"  value={form.lastName} onChange={set("lastName")} />
      </div>
      <EditField label="Phone" value={form.phone} onChange={set("phone")} type="tel" />
      <div>
        <label className="text-[12px] font-semibold text-muted mb-1.5 block">Country</label>
        <select value={form.country} onChange={set("country")}
          className="w-full rounded-xl border border-ink/12 px-3.5 py-3 text-[14px] text-ink outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/15 transition-all">
          {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <SaveBar onSave={handleSave} onCancel={onClose} saving={saving} />
    </div>
  );
}

const REOPEN_ERROR: Record<string, string> = {
  request_live: "You have an open request. Wait until it ends, or cancel it, then try again.",
  not_verified: "Your details are not locked any more. Refresh this page.",
};

/** The name was checked against an ID: changing it ends the verified status and needs a new check. */
export function LockedIdentityNote({ inReview, onReopened }: { inReview: boolean; onReopened: () => void }) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reopen = async () => {
    setBusy(true); setError(null);
    const { data, error: failed } = await supabase.rpc("reopen_identity");
    const result = data as { ok: boolean; error?: string } | null;
    if (failed || !result?.ok) {
      setError(REOPEN_ERROR[result?.error ?? ""] ?? "That didn't work. Nothing was changed. Please try again.");
      setBusy(false);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["profile"] });
    onReopened();
  };

  if (inReview) return <p className="text-[13px] text-muted mt-3">Your name can't be changed while we check your ID.</p>;
  return (
    <div className="mt-3 text-[13px] text-muted">
      <p>Your name and date of birth match the ID we checked, so they are locked.</p>
      {asking ? (
        <div className="mt-3 rounded-xl border border-line p-4">
          <p className="text-ink font-semibold">Change your details?</p>
          <p className="mt-1">You will no longer be verified until you pass a new ID check.</p>
          {error && <p role="alert" className="mt-2 text-danger-strong">{error}</p>}
          <div className="flex gap-2.5 mt-3">
            <button type="button" onClick={() => { setAsking(false); setError(null); }} disabled={busy}
              className="flex-1 py-3 rounded-xl border border-ink/10 font-bold disabled:opacity-40">Keep as is</button>
            <button type="button" onClick={() => void reopen()} disabled={busy}
              className="flex-1 py-3 rounded-xl bg-ficium text-white font-bold disabled:opacity-70">{busy ? "Unlocking…" : "Change details"}</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className="mt-1 py-2 font-bold text-ficium hover:underline">Change my details</button>
      )}
    </div>
  );
}

export function AddressEditForm({ profile, onClose }: { profile: ProfileSummary | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    addressLine1: profile?.addressLine1 ?? "",
    city:         profile?.city         ?? "",
    country:      profile?.country      ?? "Mauritius",
  });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSave = async () => {
    setSaving(true);
    const { data: { user } } = await getCachedUser();
    if (user) {
      const { error } = await supabase.from("clients")
        .update({ address_line_1: form.addressLine1, city: form.city, country: form.country })
        .eq("id", user.id);
      if (error) { console.error("Address update failed:", error.message); setSaving(false); return; }
    }
    await queryClient.invalidateQueries({ queryKey: ["profile"] });
    setSaving(false); onClose();
  };

  return (
    <div className="flex flex-col gap-3">
      <EditField label="Address line 1" value={form.addressLine1} onChange={set("addressLine1")} />
      <EditField label="City / Town"    value={form.city}         onChange={set("city")} />
      <div>
        <label className="text-[12px] font-semibold text-muted mb-1.5 block">Country</label>
        <select value={form.country} onChange={set("country")}
          className="w-full rounded-xl border border-ink/12 px-3.5 py-3 text-[14px] text-ink outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/15 transition-all">
          {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <SaveBar onSave={handleSave} onCancel={onClose} saving={saving} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

export { formatMUR } from "@/shared/lib/format";

export function formatEmployment(status: string | null): string {
  if (!status) return "—";
  const map: Record<string, string> = {
    employed: "Employed", self_employed: "Self-employed", business_owner: "Business owner",
    freelance: "Freelancer", retired: "Retired", student: "Student", unemployed: "Unemployed",
  };
  return map[status] ?? status;
}
