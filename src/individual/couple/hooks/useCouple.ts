import { useQuery } from "@tanstack/react-query";
import { getCouple } from "@/individual/couple/api/couple";

export const useCouple = () => useQuery({ queryKey: ["couple", "mine"], queryFn: getCouple, staleTime: 30_000 });
