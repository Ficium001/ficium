/**
 * @module requests/bids/components/ClosedStates
 * What the offers tab says when there is nothing left to accept: the bank declined the deal, or bidding closed.
 */
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/shared/ui";
import type { RequestStatus } from "@/individual/requests/api/requests";
import { useRelistRequest } from "@/individual/requests/hooks/useRequests";

const TONE = {
  danger:  "bg-danger-soft border-danger-line text-danger-strong",
  warning: "bg-warning-soft border-warning-line text-warning-strong",
  neutral: "bg-ink/4 border-ink/10 text-ink",
};

function Notice({ tone, title, action, children }: {
  tone: keyof typeof TONE; title: string; action: ReactNode; children: ReactNode;
}) {
  return (
    <div className={`mb-5 px-4 py-4 border rounded-2xl ${TONE[tone]}`}>
      <div className="text-[15px] font-bold mb-1">{title}</div>
      <div className="text-[13px] leading-relaxed mb-3">{children}</div>
      {action}
    </div>
  );
}

function RelistButton({ requestId }: { requestId: string }) {
  const navigate = useNavigate();
  const { mutate: relist, isPending, data, isError } = useRelistRequest(requestId);
  const error = isError ? "Couldn't relist. Check your connection and try again." : data && !data.ok ? data.error : null;
  return (
    <>
      {error && <p role="alert" className="text-[13px] text-danger-strong mb-2">{error}</p>}
      {data && !data.ok && data.code === "INCOME_REQUIRED" && (
        <Link to="/requests/new" className="inline-flex items-center min-h-11 text-[14px] font-semibold text-ficium">Start a new request</Link>
      )}
      <Button fullWidth disabled={isPending}
        onClick={() => relist(undefined, { onSuccess: (r) => { if (r.ok) navigate(`/requests/${r.requestId}`); } })}>
        {isPending ? "Relisting…" : "Relist this request"}
      </Button>
    </>
  );
}

/** Relisting a declined deal opens a NEW request (same ask, fresh window). Its old offers closed at acceptance. */
export function DealDeclinedState({ requestId }: { requestId: string }) {
  return (
    <Notice tone="danger" title="Declined by the bank" action={<RelistButton requestId={requestId} />}>
      The bank declined this deal during its review. Relisting sends the same request to every provider again, for a
      fresh round of offers.
    </Notice>
  );
}

export function BiddingClosedState({ requestId, status, bidCount }: {
  requestId: string; status: RequestStatus; bidCount: number;
}) {
  const navigate = useNavigate();

  if (status === "rejected") {
    return (
      <Notice tone="danger" title="Declined by the provider" action={<RelistButton requestId={requestId} />}>
        The institution reviewing this request wasn't able to proceed with it. This isn't necessarily a reflection of
        your profile. You can relist it to reach other providers.
      </Notice>
    );
  }
  // Closed by the client: only an expired or declined request can be relisted.
  if (status !== "expired") {
    return (
      <Notice tone="neutral" title="This request is closed"
        action={<Button fullWidth onClick={() => navigate("/requests/new")}>Post a new request</Button>}>
        {bidCount > 0 ? "Its offers can no longer be accepted. " : ""}You can post a new request at any time.
      </Notice>
    );
  }
  if (bidCount > 0) {
    return (
      <Notice tone="neutral" title="Bidding has closed" action={<RelistButton requestId={requestId} />}>
        {bidCount === 1 ? "This offer" : "These offers"} can no longer be accepted. Relist to reopen bidding for 14 days.
      </Notice>
    );
  }
  return (
    <Notice tone="warning" title="No bids received" action={<RelistButton requestId={requestId} />}>
      Your bid window closed without any offers. You can relist to give institutions another 14 days to respond.
      <ul className="list-disc pl-5 mt-2 space-y-1">
        <li>Consider increasing your max rate slightly</li>
        <li>Complete any missing profile sections</li>
        <li>Check that your dossier is fully verified</li>
      </ul>
    </Notice>
  );
}
