/** /offers/replies: what banks answered to the client's requests, up to the finished loan, deposit or investment. */
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useMyRequests } from "@/individual/requests/hooks/useRequests";
import { LoadError, PageShell } from "@/shared/ui";
import { FromBanks } from "../components/FromBanks";

export default function Replies() {
  const requests = useMyRequests();
  return (
    <PageShell max="640px">
      <Link to="/offers" className="inline-flex items-center gap-1.5 min-h-11 text-[14px] text-muted no-underline hover:text-ink"><ArrowLeft size={16} aria-hidden /> Offers</Link>
      <h1 className="mt-1 mb-4 text-[28px] font-extrabold font-display text-ink tracking-tight">From banks</h1>
      <div className="flex flex-col gap-4 pb-6">
        <LoadError what="Your requests" of={[requests]} />
        {requests.isLoading && <div role="status" aria-label="Loading" className="h-[180px] bg-white border border-line rounded-2xl animate-pulse" />}
        {requests.data && <FromBanks requests={requests.data} />}
      </div>
    </PageShell>
  );
}
