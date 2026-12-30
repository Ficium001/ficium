/**
 * @module shared/notifications/useUnreadCount
 * How many alerts are unread, for the bell on any page. The alerts module uses the same query key, so marking as
 * read or clearing updates this too.
 */
import { useQuery } from "@tanstack/react-query";
import { api, need } from "@/shared/lib/api";

const POLL_MS = 30_000;

/** Asked every 30 seconds while the app is in front, and on return to it. Never in the background. */
export function useUnreadCount(userId: string | null) {
  return useQuery({
    queryKey:             ["notifications", "unread", userId ?? ""],
    queryFn:              async () => need(await api.get<{ count: number }>("/notifications/unread")).count,
    enabled:              !!userId,
    refetchInterval:      POLL_MS,
    refetchOnWindowFocus: true,
    staleTime:            POLL_MS - 5_000,
  });
}
