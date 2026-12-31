/**
 * /offers: what Ficium posts. A category on top, filters under it: those that fit the client's pay, those they saved. Both are in
 * the address. A post names no bank: the client asks, and any bank with that product can reply (/offers/replies).
 * What the client earns is never written here.
 */
import { Link, useSearchParams } from "react-router-dom";
import { Bookmark, Check, ChevronRight, Wallet } from "lucide-react";
import { offered, useCatalog } from "@/individual/requests/catalog/useCatalog";
import { useMyRequests } from "@/individual/requests/hooks/useRequests";
import { useIncome } from "@/individual/requests/income/income";
import { LoadError, PageShell } from "@/shared/ui";
import { isGoing, toChoose } from "../components/FromBanks";
import { OfferCard } from "../components/OfferCard";
import { useOffers } from "../hooks/useOffers";
import { useSaved } from "../hooks/useSaved";
import { withProducts } from "../lib/listed";

const FILTERS = [{ key: "fits", label: "Fits my pay", Icon: Wallet }, { key: "saved", label: "Saved", Icon: Bookmark }] as const;
const action = "mt-4 inline-flex items-center min-h-11 px-5 rounded-pill bg-ficium text-white text-[14px] font-semibold no-underline hover:bg-ficium-deep";

export default function Offers() {
  const [params, setParams] = useSearchParams();
  const offers = useOffers(), income = useIncome(true), saved = useSaved(), { catalog, loading } = useCatalog();
  const all = withProducts(offers.data?.posts ?? [], offered(catalog), income.data);
  const categories = (offers.data?.categories ?? []).filter((c) => all.some((o) => o.post.category === c.code));
  const category = categories.find((c) => c.code === params.get("category"))?.code;
  const only = { fits: params.has("fits"), saved: params.has("saved") };
  const noPay = !!income.data && !income.data.income;
  const shown = all.filter((o) => (!category || o.post.category === category) && (!only.fits || o.pay?.fits) && (!only.saved || saved.ids.includes(o.post.id)));

  const set = (key: string, value?: string) => setParams((was) => {
    const to = new URLSearchParams(was);
    if (value) to.set(key, value); else to.delete(key);
    return to;
  }, { replace: true });
  const failed = [offers, ...(only.fits ? [income] : []), ...(only.saved ? [saved.query] : [])].some((x) => x.isLoadingError);
  const waiting = loading || offers.isLoading || (only.fits && income.isLoading) || (only.saved && saved.query.isLoading);

  return (
    <PageShell max="640px">
      <div className="flex flex-col gap-4 pb-6">
        <h1 className="pt-2 text-[28px] font-extrabold font-display text-ink tracking-tight">Offers</h1>

        {all.length > 0 && <div className="flex flex-col gap-3">
          <div role="group" aria-label="Category" className="flex gap-5 overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0 border-b border-line">
            {[{ code: undefined, label: "All" }, ...categories].map((c) => (
              <button key={c.code ?? ""} type="button" aria-pressed={category === c.code} onClick={() => set("category", c.code)}
                className={`min-h-12 -mb-px shrink-0 text-[15px] font-semibold border-b-2 transition-colors ${category === c.code ? "text-ink border-ficium" : "text-muted border-transparent hover:text-ink"}`}>{c.label}</button>
            ))}
          </div>
          <div role="group" aria-label="Filters" className="flex gap-2">
            {FILTERS.map(({ key, label, Icon }) => (
              <button key={key} type="button" aria-pressed={only[key]} onClick={() => set(key, only[key] ? undefined : "1")}
                className={`min-h-11 px-4 inline-flex items-center gap-2 rounded-full border text-[14px] font-semibold transition-colors ${only[key] ? "bg-ink text-white border-ink" : "bg-white text-ink border-line hover:border-line-strong"}`}>
                {only[key] ? <Check size={16} aria-hidden /> : <Icon size={16} aria-hidden />} {label}
              </button>
            ))}
          </div>
        </div>}

        <BankReplies />
        <LoadError what="Offers" of={[offers]} />
        {only.fits && <LoadError what="Your pay" of={[income]} />}
        {only.saved && <LoadError what="Your saved offers" of={[saved.query]} />}
        {saved.failed && <p role="alert" className="text-[14px] text-danger-strong">That couldn't be saved. Try again.</p>}

        {waiting ? (
          <div className="flex flex-col gap-3" role="status" aria-label="Loading offers">
            {[0, 1].map((i) => <div key={i} className="h-[220px] bg-white border border-line rounded-2xl animate-pulse" />)}
          </div>
        ) : only.fits && noPay ? (
          <div className="bg-white border border-line rounded-2xl p-5">
            <p className="text-[16px] font-semibold text-ink">See which loans fit your pay</p>
            <p className="text-[14px] text-muted mt-1 leading-normal">Tell us what you earn and repay each month. Banks ask for it too, so you won't type it again.</p>
            <Link to="/profile/pay" className={action}>Add my pay</Link>
          </div>
        ) : !failed && shown.length === 0 && (
          <div className="bg-white border border-line rounded-2xl p-6 text-center">
            <p className="text-[15px] font-semibold text-ink">{only.saved && !only.fits ? "Nothing saved here" : only.fits ? "No loan here fits your pay right now" : "No offers right now"}</p>
            <p className="text-[14px] text-muted mt-1 leading-normal">{only.saved && !only.fits ? "Tap Save on an offer to find it here while it is shown." : "You can ask for any product at any time."}</p>
            {only.fits || only.saved
              ? <button type="button" onClick={() => setParams({}, { replace: true })} className="mt-3 min-h-11 text-[14px] font-semibold text-ficium">Show all offers</button>
              : <Link to="/requests/new" className="mt-3 inline-flex items-center min-h-11 text-[14px] font-semibold text-ficium no-underline hover:underline">See all products</Link>}
          </div>
        )}
        {!waiting && shown.map((o) => <OfferCard key={o.post.id} offer={o} category={categories.find((c) => c.code === o.post.category)?.label} />)}

        <details className="text-[14px] text-muted">
          <summary className="min-h-11 flex items-center justify-center font-semibold text-ficium cursor-pointer">How this works</summary>
          <div className="space-y-2.5 leading-relaxed pb-2">
            <p>Ficium writes these and shows each for a number of days. They name no bank and give no rate. When you ask, banks with that product can reply, and only their reply has a rate.</p>
            <p><strong className="text-ink">Fits my pay</strong> takes the loan in the example, at an example rate, adds what you repay now, and compares both with your pay before deductions. The most we count as fitting depends on the product, and its page shows it. <Link to="/profile/pay" className="font-semibold text-ficium">Change my pay</Link></p>
            <p>We work it out on your device and don't keep it. It is an example, not a decision: each bank has its own limits, and checks your credit record too.</p>
            <p>We count how often each offer is seen, opened, saved and shared, as totals without names.</p>
          </div>
        </details>
      </div>
    </PageShell>
  );
}

/** One line, while a request is going. */
function BankReplies() {
  const requests = useMyRequests().data ?? [], going = requests.filter(isGoing).length, replies = toChoose(requests);
  if (going === 0) return null;
  return (
    <Link to="/offers/replies" className="flex items-center justify-between gap-3 min-h-13 px-4 rounded-2xl bg-ficium/8 text-[15px] font-semibold text-ficium no-underline">
      {replies > 0 ? `${replies} ${replies === 1 ? "offer" : "offers"} from banks to read` : `${going} ${going === 1 ? "request" : "requests"} with banks`} <ChevronRight size={18} aria-hidden className="shrink-0" />
    </Link>
  );
}
