/**
 * /offers: what Ficium posts, those that fit the client's pay apart from the rest, and what banks replied to their requests.
 * A post names no bank: the client asks, and any bank with that product can reply. The open tab and category are in the address.
 */
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { offered, useCatalog } from "@/individual/requests/catalog/useCatalog";
import { useMyRequests } from "@/individual/requests/hooks/useRequests";
import { repaidNow, useIncome } from "@/individual/requests/income/income";
import { formatHome } from "@/shared/lib/format";
import { LoadError, PageShell } from "@/shared/ui";
import { share } from "../api/offers";
import { FromBanks, toChoose } from "../components/FromBanks";
import { OfferCard } from "../components/OfferCard";
import { useOffers } from "../hooks/useOffers";
import { sortOffers } from "../lib/sort";
import type { OfferPost } from "../types";

type Tab = "fits" | "others" | "banks";
const TABS: { key: Tab; label: string }[] = [{ key: "fits", label: "Fits my pay" }, { key: "others", label: "Others" }, { key: "banks", label: "From banks" }];

export default function Offers() {
  const waiting = [useOffers(), useMyRequests(), useIncome(true)].map((q) => q.isLoading), { loading } = useCatalog();
  return (
    <PageShell max="640px">
      <div className="flex flex-col gap-4 pb-6">
        <div className="pt-2">
          <h1 className="text-[28px] font-extrabold font-display text-ink tracking-tight">Offers</h1>
          <p className="text-[14px] text-muted mt-1">Posted by Ficium. You ask, and banks reply with their own offers.</p>
        </div>
        {loading || waiting.includes(true) ? (
          <div className="flex flex-col gap-3" role="status" aria-label="Loading offers">
            {[0, 1].map((i) => <div key={i} className="h-[220px] bg-white border border-line rounded-2xl animate-pulse" />)}
          </div>
        ) : <Lists />}
      </div>
    </PageShell>
  );
}

/** Everything is loaded, or has failed. */
function Lists() {
  const [params, setParams] = useSearchParams();
  const offers = useOffers(), requests = useMyRequests(), income = useIncome(true);
  const sorted = sortOffers(offers.data?.posts ?? [], offered(useCatalog().catalog), income.data);
  const replies = toChoose(requests.data ?? []);
  const pay = income.data?.income;
  const count: Record<Tab, number> = { fits: sorted.fits.length, others: sorted.others.length, banks: replies };

  // Opens where there is something for them, and stays there when more arrives. A loan can only fit once we know the pay.
  const [first] = useState<Tab>(() => (replies > 0 ? "banks" : count.fits > 0 || (income.data && !pay && sorted.others.some((o) => o.product.maxPaySharePct)) ? "fits" : "others"));
  const tab = TABS.find((t) => t.key === params.get("tab"))?.key ?? first;
  const inTab = tab === "banks" ? [] : sorted[tab];
  const categories = (offers.data?.categories ?? []).filter((c) => inTab.some((o) => o.post.category === c.code));
  const category = categories.find((c) => c.code === params.get("category"))?.code;
  const shown = category ? inTab.filter((o) => o.post.category === category) : inTab;
  const open = (next: { tab?: Tab; category?: string | null }) => setParams((was) => {
    const to = new URLSearchParams(was);
    to.set("tab", next.tab ?? tab);
    if (next.category) to.set("category", next.category); else if (next.category === null) to.delete("category");
    return to;
  }, { replace: true });
  const pill = (on: boolean) => `min-h-11 px-4 rounded-full text-[14px] font-semibold border shrink-0 transition-colors ${on ? "bg-ink text-white border-ink" : "bg-white text-ink border-line hover:border-line-strong"}`;

  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  const shareIt = async (o: OfferPost) => { if (await share(o)) setCopied(true); };

  return (
    <>
      <div role="group" aria-label="Which offers" className="grid grid-cols-[auto_auto_auto] gap-1 p-1 rounded-2xl bg-ink/5">
        {TABS.map((t) => (
          <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => open({ tab: t.key })}
            className={`min-h-11 px-1 rounded-xl text-[14px] font-semibold transition-colors ${tab === t.key ? "bg-white text-ink shadow-xs" : "text-muted hover:text-ink"}`}>
            {t.label}{count[t.key] > 0 && <span className={`ml-1.5 tabular-nums ${tab === t.key ? "text-ficium" : ""}`}>{count[t.key]}</span>}
          </button>
        ))}
      </div>

      {tab === "banks" ? <>
        <LoadError what="Your requests" of={[requests]} />
        {requests.data && <FromBanks requests={requests.data} />}
      </> : <>
        <LoadError what="Offers" of={[offers]} />
        {tab === "fits" && <LoadError what="Your pay" of={[income]} />}

        {tab === "fits" && offers.data && income.data && (pay
          ? <p className="text-[14px] text-muted leading-normal">
              Compared with your pay of {formatHome(Math.round(pay))} a month{repaidNow(income.data.loans) > 0 && ` and the ${formatHome(repaidNow(income.data.loans))} you repay now`}.{" "}
              <Link to="/profile/pay" className="font-semibold text-ficium no-underline hover:underline">Change</Link>
            </p>
          : <div className="bg-white border border-line rounded-2xl p-5">
              <p className="text-[16px] font-semibold text-ink">See which loans fit your pay</p>
              <p className="text-[14px] text-muted mt-1 leading-normal">Tell us what you earn and repay each month. It is what banks ask for too, so you won't type it again.</p>
              <Link to="/profile/pay" className="mt-4 inline-flex items-center min-h-11 px-5 rounded-pill bg-ficium text-white text-[14px] font-semibold no-underline hover:bg-ficium-deep">Add my pay</Link>
            </div>)}

        {categories.length > 1 && (
          <div role="group" aria-label="Category" className="flex gap-2 overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
            <button type="button" aria-pressed={!category} onClick={() => open({ category: null })} className={pill(!category)}>All</button>
            {categories.map((c) => <button key={c.code} type="button" aria-pressed={category === c.code} onClick={() => open({ category: c.code })} className={pill(category === c.code)}>{c.label}</button>)}
          </div>
        )}

        {shown.map((o) => <OfferCard key={o.post.id} offer={o} category={categories.find((c) => c.code === o.post.category)?.label} onShare={shareIt} />)}

        {offers.data && shown.length === 0 && (tab === "others" || !!pay) && (
          <div className="bg-white border border-line rounded-2xl p-6 text-center">
            <p className="text-[15px] font-semibold text-ink">{tab === "fits" && count.others > 0 ? "No loan here fits your pay right now" : "No offers here right now"}</p>
            <p className="text-[14px] text-muted mt-1 leading-normal">{tab === "fits" && count.others > 0 ? "The rest are under Others. " : ""}You can ask for any product at any time.</p>
            <Link to="/requests/new" className="mt-3 inline-flex items-center min-h-11 text-[14px] font-semibold text-ficium no-underline hover:underline">See all products</Link>
          </div>
        )}

        <details className="text-[14px] text-muted">
          <summary className="min-h-11 flex items-center justify-center font-semibold text-ficium cursor-pointer">How this works</summary>
          <div className="space-y-2.5 leading-relaxed pb-2">
            <p>Ficium writes these and shows each for a number of days. They name no bank and give no rate. When you ask, banks with that product can reply, and only their reply has a rate.</p>
            <p><strong className="text-ink">Fits my pay</strong> takes the loan in the example, at an example rate, adds what you repay now, and compares both with your pay before deductions. The most we count as fitting depends on the product, and its page shows it. Savings, investments and cards are under Others.</p>
            <p>We work it out on your device and don't keep it. It is an example, not a decision: each bank has its own limits, and checks your credit record too.</p>
          </div>
        </details>
      </>}

      <div role="status" aria-live="polite" className={copied ? "fixed left-1/2 -translate-x-1/2 bottom-24 z-50 bg-ink text-white text-[14px] font-semibold px-4 py-2 rounded-full" : "sr-only"}>{copied && "Link copied"}</div>
    </>
  );
}
