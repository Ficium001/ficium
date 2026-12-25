/**
 * A brake on one caller hammering the API: at most PER_MINUTE calls a minute for each borrower (each
 * address, when signed out), counted by this copy of the server. The app itself makes a few dozen on
 * its busiest screen. What must be exact, such as one-time codes, has its own limits.
 */
export const PER_MINUTE = 300;
const MINUTE = 60_000;

/** Counts a call; returns the seconds to wait, or 0 when it may go on. */
export function createFloodGuard(now: () => number = Date.now, limit = PER_MINUTE) {
  let started = now();
  let calls = new Map<string, number>();

  return (caller: string): number => {
    const t = now();
    if (t - started >= MINUTE) {
      started = t;
      calls = new Map();
    }
    const n = (calls.get(caller) ?? 0) + 1;
    calls.set(caller, n);
    return n > limit ? Math.ceil((started + MINUTE - t) / 1000) : 0;
  };
}
