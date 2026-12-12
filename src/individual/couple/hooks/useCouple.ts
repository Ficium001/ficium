import { useQuery } from "@tanstack/react-query";
import {
  getCouple,
} from "@/individual/couple/api/couple";

const CoupleQueryKeys = {
  mine: ["couple", "mine"] as const,
} as const;

export function useCouple() {
  return useQuery({
    queryKey: CoupleQueryKeys.mine,
    queryFn: getCouple,
    staleTime: 30 * 1000,
    select: (result) => (result.ok ? result.data : { couple: null }),
  });
}

