/**
 * What a product is, who can ask for it, the main rules and the papers to have ready: read before the first
 * question, and before the ID check. The words come from the admin site (Products). No rate and no return:
 * only a bank's offer has one. Opened from the Offers tab (?offer=), that offer comes first.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, ChevronDown, Loader2 } from "lucide-react";
import { useProfile } from "@/individual/dashboard/hooks/useDashboard";
import type { ProfileSummary } from "@/individual/dashboard/api/profile";
import { safeMedia } from "@/individual/offers/api/offers";
import { OfferActions } from "@/individual/offers/components/OfferActions";
import { OfferVideo } from "@/individual/offers/components/OfferVideo";
import { useOffers } from "@/individual/offers/hooks/useOffers";
import { count } from "@/individual/offers/lib/count";
import type { OfferPost } from "@/individual/offers/types";
import { PageShell } from "@/shared/ui";
import { COLORS } from "../catalog/colors";
import { PRODUCT_ICONS } from "../catalog/icons";
import type { CatalogProduct } from "../catalog/types";
import { inGroup, productForLink, useCatalog } from "../catalog/useCatalog";
import { FitsPay, type Wanted } from "../income/FitsPay";
import type { Start } from "../lib/start";

const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const howLong = (from: number, to: number) =>
  from % 12 === 0 && to % 12 === 0 ? `${from / 12} to ${to / 12} years` : `${from} to ${to} months`;

/** The term only where it is asked. No amounts: the limits are our form's, and a bank may lend more or less. */
function facts(p: CatalogProduct): [label: string, value: string][] {
  return [
    ...(p.questions.some((q) => q.key === "__term") ? [["How long", howLong(p.minTerm, p.maxTerm)] as [string, string]] : []),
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
  const offer = useSearchParams()[0].get("offer");
  const { catalog, loading } = useCatalog();
  const offers = useOffers(!!offer);
  const p = productForLink(catalog, code);

  if (loading || offers.isLoading) return <Frame><div role="status" aria-label="Loading" className="grid place-items-center py-24"><Loader2 size={28} className="text-ficium animate-spin" /></div></Frame>;
  if (!p) return <Navigate to="/requests/new" replace />; // not offered: choose from what is
  // One that has ended: the product is still there to ask for.
  const post = offers.data?.posts.find((x) => x.id === offer && x.product === p.code);
  return <Product key={`${p.code} ${post?.id}`} p={p} post={post} />;
}

function Product({ p, post }: { p: CatalogProduct; post?: OfferPost }) {
  const { data: profile } = useProfile();
  const list = (useLocation().state as { list?: string } | null)?.list ?? "";
  // The example of the offer, for the client to change. Otherwise they say it themselves.
  const [wanted, setWanted] = useState<Wanted>({ amount: post?.amount ?? null, termMonths: post?.term ?? p.defaultTerm });
  useEffect(() => { if (post) count(post.id, "opened"); }, [post]);

  const Icon = PRODUCT_ICONS[p.icon];
  const { color, iconBg } = COLORS[p.color];
  const { info } = p;
  const rows = facts(p);
  const next = nextStep(profile?.kycStatus, p.code);
  const start: Start = { postId: post?.id, ...(wanted.amount && { amount: wanted.amount, termMonths: wanted.termMonths }) };
  const image = safeMedia(post?.image), video = safeMedia(post?.video);
  const Name = post ? "h2" : "h1";

  return (
    <Frame>
      <Link to={post ? `/offers${list}` : "/dashboard"} className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink">
        <ArrowLeft size={16} aria-hidden /> {post ? "Offers" : "Home"}
      </Link>
      {post && <div className="mt-2 mb-7">
        {video ? <div className="mb-4"><OfferVideo post={post.id} src={video} poster={image} about={post.alt ?? post.title} /></div>
          : image && <img src={image} alt={post.alt ?? ""} className="w-full aspect-[4/3] object-cover rounded-2xl bg-surface mb-4" />}
        <h1 className="font-display text-[28px] font-extrabold text-ink leading-tight">{post.title}</h1>
        <p className="mt-2 text-[16px] text-fg-2 leading-normal whitespace-pre-line">{post.text}</p>
        <div className="mt-4 border-b border-line"><OfferActions post={post} /></div>
      </div>}
      <div className="flex items-center gap-3 mt-2 mb-3">
        <span aria-hidden className={`w-12 h-12 rounded-2xl grid place-items-center shrink-0 ${iconBg}`}><Icon size={22} className={color} /></span>
        <Name className={`font-display font-extrabold text-ink leading-tight ${post ? "text-[22px]" : "text-[28px]"}`}>{p.label}</Name>
      </div>
      <p className="text-[15px] text-fg-2 leading-normal">{info?.about ?? p.hint}</p>

      {rows.length > 0 && <dl className="mt-4 rounded-2xl bg-white border border-line px-4">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5 border-b border-line last:border-0">
            <dt className="text-[13px] text-muted shrink-0">{label}</dt>
            <dd className="text-[14px] font-semibold text-ink text-right">{value}</dd>
          </div>
        ))}
      </dl>}

      {p.maxPaySharePct && <FitsPay product={p} wanted={wanted} onChange={setWanted} />}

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
        <Link to={next.to} state={start} className="flex items-center justify-center gap-2 min-h-13 rounded-pill bg-ficium text-white text-[16px] font-semibold no-underline hover:bg-ficium-deep transition-colors">
          {next.label} <ArrowRight size={17} aria-hidden />
        </Link>
      </div>
    </Frame>
  );
}
