import { useQuery } from "@tanstack/react-query";
import { fetchBankDocuments } from "@/individual/requests/documents/api/documents";
import { fetchLoanTracker } from "../api/tracker";

const TrackerKeys = {
  detail: (requestId: string) => ["tracker", requestId] as const,
};

export function useLoanTracker(requestId: string, enabled = true) {
  return useQuery({
    queryKey: TrackerKeys.detail(requestId),
    queryFn:  () => fetchLoanTracker(requestId),
    enabled:  !!requestId && enabled,
    staleTime: 60_000,   // pipeline stages change infrequently
    retry: 1,
  });
}

/** How many required documents the bank still waits for from the client. 0 while it is not known. */
export function useDocumentsOwed(requestId: string): number {
  const { data } = useQuery({
    queryKey: [...TrackerKeys.detail(requestId), "documents"],
    queryFn:  () => fetchBankDocuments(requestId),
    enabled:  !!requestId,
    staleTime: 60_000,
    retry: 1,
  });
  return data?.items.filter((i) => i.provided_by === "borrower" && i.mandatory && i.awaiting_borrower).length ?? 0;
}
