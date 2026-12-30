/** Which banks see the client's requests: their own list, and the choice for one request. The database enforces both. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, need } from "@/shared/lib/api";

export type Bank = { id: string; name: string };
export type BankChoices = {
  /** Switched on by Ficium. Off, a list already made still counts and can only get shorter. */
  on: boolean;
  /** Banks that must still see a request when some are left out. */
  min_left: number;
  banks: (Bank & { left_out: boolean })[];
};
export type RequestBanks = { can_let_in: boolean; left_out: Bank[] };

const KEY = ["bank-choices"];

/** With a product: the banks that could offer it. Without: every bank in the client's country. */
export const useBankChoices = (product?: string, enabled = true) => useQuery({
  queryKey: [...KEY, product ?? "all"], enabled, staleTime: 60_000,
  queryFn: async () => need(await api.get<BankChoices>(product ? `/bank-choices?product=${encodeURIComponent(product)}` : "/bank-choices")),
});

export function useSaveBankList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (leftOut: string[]) => need(await api.patch<BankChoices>("/bank-choices", { leftOut })),
    onSuccess: (saved) => {
      qc.setQueryData([...KEY, "all"], saved);
      void qc.invalidateQueries({ queryKey: KEY, refetchType: "none" });
    },
  });
}

export function useLetIn(requestId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (bank: string) => need(await api.post<RequestBanks>(`/requests/${requestId}/banks/${bank}`)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["requests"] }),
  });
}

/** Whom this request is kept from: what they chose for it, else their list. */
export const outOf = (c: BankChoices, chosen: string[] | null) => c.banks.filter((b) => (chosen ? chosen.includes(b.id) : b.left_out));

/** So few banks left that the server would refuse it. */
export const isTooFew = (c: BankChoices, chosen: string[] | null) => {
  const out = outOf(c, chosen).length;
  return out > 0 && c.banks.length - out < c.min_left;
};

export const names = (banks: Bank[]) => banks.map((b) => b.name).join(", ").replace(/, ([^,]*)$/, " and $1");
