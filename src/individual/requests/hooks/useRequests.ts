import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getMyRequests,
  getRequest,
  getRequestBids,
  getBidsForRequests,
  acceptBid,
  cancelRequest, relistRequest, setNamedBidderConsent, afterAccept,
  type AfterAcceptOutcome, type Bid,
} from "@/individual/requests/api/requests";

// ── Query keys ────────────────────────────────────────────────────────────────
const RequestQueryKeys = {
  all:      ["requests"]                          as const,
  mine:     ["requests", "mine"]                  as const,
  detail:   (id: string) => ["requests", id]      as const,
  bids:     (id: string) => ["requests", id, "bids"] as const,
  bulkBids: (ids: string[]) => ["requests", "bulk-bids", ...ids.slice().sort()] as const,
} as const;

export function useMyRequests() {
  return useQuery({
    queryKey: RequestQueryKeys.mine,
    queryFn:  getMyRequests,
    staleTime: 60 * 1000,
  });
}

/**
 * Bulk-fetches full Bid[] for a set of request ids in one call.
 * Pass the ids of open requests as soon as you have them (even before
 * useMyRequests fully resolves on a later render) so this can run in
 * parallel with the requests list fetch instead of waiting on it —
 * removes the second-stage network waterfall that made LiveOffersSection
 * pop in 2-3s after the rest of the dashboard.
 */
export function useMyOpenRequestBids(requestIds: string[]) {
  return useQuery({
    queryKey: RequestQueryKeys.bulkBids(requestIds),
    queryFn:  () => getBidsForRequests(requestIds),
    enabled:  requestIds.length > 0,
    staleTime: 30 * 1000,
  });
}

export function useRequest(id: string) {
  return useQuery({
    queryKey: RequestQueryKeys.detail(id),
    queryFn:  () => getRequest(id),
    enabled:  !!id,
  });
}

export function useRequestBids(requestId: string) {
  return useQuery({
    queryKey: RequestQueryKeys.bids(requestId),
    queryFn:  () => getRequestBids(requestId),
    enabled:  !!requestId,
    staleTime: 30 * 1000,
  });
}

export function useAcceptBid(requestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bid: Bid) => acceptBid(bid.id, requestId),
    // Never queue an acceptance while offline to replay later: it must fail
    // now and be retried deliberately by the user.
    networkMode: "always",
    onSuccess: () => {
      // Invalidate request detail (status: open → accepted), list, bids, and tracker
      queryClient.invalidateQueries({ queryKey: RequestQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: RequestQueryKeys.detail(requestId) });
      queryClient.invalidateQueries({ queryKey: RequestQueryKeys.bids(requestId) });
      queryClient.invalidateQueries({ queryKey: ["tracker", requestId] });
    },
  });
}

export function useAfterAccept(requestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { outcome: AfterAcceptOutcome; amount?: number }) => afterAccept(requestId, v.outcome, v.amount),
    networkMode: "always",
    onSuccess: (res) => { if (res.ok) queryClient.invalidateQueries({ queryKey: RequestQueryKeys.all }); },
  });
}

export function useCancelRequest(requestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => cancelRequest(requestId),
    networkMode: "always",
    onSuccess: (res) => {
      if (!res.ok) return;
      queryClient.invalidateQueries({ queryKey: RequestQueryKeys.all });
      queryClient.invalidateQueries({ queryKey: RequestQueryKeys.detail(requestId) });
    },
  });
}

export function useRelistRequest(requestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => relistRequest(requestId),
    networkMode: "always",
    onSuccess: (res) => {
      if (res.ok) queryClient.invalidateQueries({ queryKey: RequestQueryKeys.all });
    },
  });
}

export function useNamedBidderConsent(requestId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { consent: boolean; fields: string[] }) => setNamedBidderConsent(requestId, v.consent, v.fields),
    networkMode: "always",
    onSuccess: (res) => {
      if (!res.ok) return;
      queryClient.invalidateQueries({ queryKey: RequestQueryKeys.detail(requestId) });
    },
  });
}

export type { Bid,  };
