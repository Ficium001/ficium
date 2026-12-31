import { useQuery } from "@tanstack/react-query";
import { useHome } from "@/shared/settings/home";
import { listOffers } from "../api/offers";

/** What is on show in the client's country. */
export function useOffers(on = true) {
  const { country } = useHome();
  return useQuery({ queryKey: ["offers", country], queryFn: () => listOffers(country), enabled: on, staleTime: 60_000 });
}
