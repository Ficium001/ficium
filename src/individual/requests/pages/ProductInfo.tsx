/**
 * What a product is, who can ask for it, the main rules and the papers to have ready: read before the first
 * question, and before the ID check. The words come from the admin site (Products). No rate and no return:
 * only a bank's offer has one.
 */
import type { ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, ChevronDown, Loader2 } from "lucide-react";
import { useProfile } from "@/individual/dashboard/hooks/useDashboard";
import type { ProfileSummary } from "@/individual/dashboard/api/profile";
import { formatMUR } from "@/shared/lib/format";
import { PageShell } from "@/shared/ui";
import { COLORS } from "../catalog/colors";
import { PRODUCT_ICONS } from "../catalog/icons";
import type { CatalogProduct } from "../catalog/types";
import { inGroup, productForLink, useCatalog } from "../catalog/useCatalog";

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const howLong = (from: number, to: number) =>
  from % 12 === 0 && to % 12 === 0 ? `${from / 12} to ${to / 12} years` : `${from} to ${to} months`;

/** The product's own limits, only where it asks for them. */
function facts(p: CatalogProduct): [label: string, value: string][] {
  const asks = (key: string) => p.questions.some((q) => q.key === key);
  const borrow = inGroup("borrow")(p);
  return [
    ...(asks("__amount") ? [[p.productType === "savings_plan" ? "Each month" : borrow ? "You can ask for" : "You can put in",
      `${formatMUR(p.minAmount)} to ${formatMUR(p.maxAmount)}`] as [string, string]] : []),
    ...(asks("__term") ? [["How long", howLong(p.minTerm, p.maxTerm)] as [string, string]] : []),
    ...(!inGroup("invest")(p) ? [["Rate", "Each bank gives its own"] as [string, string]] : []),
  ];
}

/** Where the button goes: the questions, or the ID check that comes first. */
function nextStep(kyc: ProfileSummary["kycStatus"] | undefined, code: string): { to: string; label: string; note?: string } {
  if (kyc === "pending_review" || kyc === "under_review")
    return { to: "/onboarding/kyc-pending", label: "See my ID check", note: "We are checking your ID. You can ask once it is done." };
  if (kyc && kyc !== "verified")
    return { to: "/onboarding/kyc", label: "Check my ID", note: "You can ask once we have checked your ID." };
  return { to: `/requests/new?type=${code}`, label: "Start my request" };
}

function Section({ title, lines, open = false }: { title: string; lines: string[]; open?: boolean }) {
  return (
    <details open={open} className="group border-b border-line last:border-0">
      <summary className="flex items-center justify-between gap-4 min-h-13 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        <ChevronDown size={18} aria-hidden className="text-muted shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="pb-4 space-y-1.5 text-[14px] text-fg-2 leading-normal list-disc pl-5 marker:text-muted">
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
    </details>
  );
}

const Frame = ({ children }: { children: ReactNode }) => <PageShell max="600px">{children}</PageShell>;

export default function ProductInfo() {
  const { code = "" } = useParams();
  const { catalog, loading } = useCatalog();
  const { data: profile } = useProfile();
  const p = productForLink(catalog, code);

  if (loading) return <Frame><div role="status" aria-label="Loading" className="grid place-items-center py-24"><Loader2 size={28} className="text-ficium animate-spin" /></div></Frame>;
  if (!p) return <Navigate to="/requests/new" replace />; // not offered: choose from what is

  const Icon = PRODUCT_ICONS[p.icon];
  const { color, iconBg } = COLORS[p.color];
  const { info } = p;
  const next = nextStep(profile?.kycStatus, p.code);

  return (
    <Frame>
      <Link to="/dashboard" className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink">
        <ArrowLeft size={16} aria-hidden /> Home
      </Link>
      <div className="flex items-center gap-3 mt-2 mb-3">
        <span aria-hidden className={`w-12 h-12 rounded-2xl grid place-items-center shrink-0 ${iconBg}`}><Icon size={22} className={color} /></span>
        <h1 className="font-display text-[28px] font-extrabold text-ink leading-tight">{p.label}</h1>
      </div>
      <p className="text-[15px] text-fg-2 leading-normal">{info?.about ?? p.hint}</p>

      <dl className="mt-4 rounded-2xl bg-white border border-line px-4">
        {facts(p).map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5 border-b border-line last:border-0">
            <dt className="text-[13px] text-muted shrink-0">{label}</dt>
            <dd className="text-[14px] font-semibold text-ink text-right">{value}</dd>
          </div>
        ))}
      </dl>

      {info && (
        <>
          <div className="mt-3 rounded-2xl bg-white border border-line px-4">
            <Section title="Who can ask" lines={info.who} open />
            <Section title="Main rules" lines={info.rules} open />
            <Section title="Have these ready" lines={info.papers} />
            <Section title="Before you decide" lines={info.watch} />
          </div>
          <p className="mt-4 text-[13px] text-muted leading-relaxed">
            Last checked on {day(info.checkedOn)}.{info.source ? ` Source: ${info.source}.` : ""} Each bank decides for itself and can ask for more.
            General information, not advice.
          </p>
        </>
      )}

      {/* The strip below fills the gap down to the menu, so the text does not show through it. */}
      <div className="sticky z-10 bottom-[80px] mt-4 pt-3 pb-2 bg-paper after:content-[''] after:absolute after:inset-x-0 after:top-full after:h-5 after:bg-paper">
        {next.note && <p className="text-[13px] text-muted text-center mb-2">{next.note}</p>}
        <Link to={next.to} className="flex items-center justify-center gap-2 min-h-13 rounded-pill bg-ficium text-white text-[16px] font-semibold no-underline hover:bg-ficium-deep transition-colors">
          {next.label} <ArrowRight size={17} aria-hidden />
        </Link>
      </div>
    </Frame>
  );
}
