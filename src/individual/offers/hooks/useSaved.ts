/** The offers the client saved: their own list. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listSaved, setSaved } from "../api/offers";

const KEY = ["offers", "saved"] as const;

export function useSaved() {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: listSaved, staleTime: 60_000 });
  const change = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => setSaved(id, on),
    onMutate: async ({ id, on }) => {   // at once on the screen, and back if it fails
      await cache.cancelQueries({ queryKey: KEY });
      const was = cache.getQueryData<string[]>(KEY);
      cache.setQueryData<string[]>(KEY, (list = []) => (on ? [id, ...list.filter((x) => x !== id)] : list.filter((x) => x !== id)));
      return { was };
    },
    onError: (_e, _v, before) => cache.setQueryData(KEY, before?.was),
    onSettled: () => cache.invalidateQueries({ queryKey: KEY }),
  });
  return { query, ids: query.data ?? [], save: (id: string, on: boolean) => change.mutate({ id, on }), failed: change.isError };
}
