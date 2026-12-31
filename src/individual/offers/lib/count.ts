/**
 * What happens to an offer on the screen: seen, opened, shared, its video played. Sent a few at a time, as totals that name
 * nobody (docs: /offer-posts/counts). Nothing waits for it, and one that can't be sent is let go.
 */
import { api } from "@/shared/lib/api";

export type Happened = "viewed" | "opened" | "shared" | "played" | "finished";
interface Event { post: string; what: Happened; first?: true }

const WAIT = 3_000, AGAIN = 30 * 60_000, SEEN = "ficium_offers_seen";
const queue: Event[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const seenAt = new Map<string, number>();

/** True once for each post on this phone or browser. Where nothing can be kept, never: too few is better than too many. */
function firstTime(post: string): boolean {
  try {
    const seen = JSON.parse(localStorage.getItem(SEEN) ?? "[]") as string[];
    if (seen.includes(post)) return false;
    localStorage.setItem(SEEN, JSON.stringify([...seen, post].slice(-300)));
    return true;
  } catch { return false; }
}

export function sendCounts(): void {
  clearTimeout(timer); timer = undefined;
  while (queue.length > 0) void api.post("/offer-posts/counts", { events: queue.splice(0, 100) });
}

export function count(post: string, what: Happened): void {
  if (what === "viewed") {   // scrolling back to it, or changing the filter, is the same look
    if (Date.now() - (seenAt.get(post) ?? -Infinity) < AGAIN) return;
    seenAt.set(post, Date.now());
  }
  queue.push({ post, what, ...(what === "viewed" && firstTime(post) && { first: true }) });
  timer ??= setTimeout(sendCounts, WAIT);
}

if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") sendCounts(); });
