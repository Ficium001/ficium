/**
 * The borrower's activity log, for the few things our server can't see by itself. What the server
 * does, it writes down itself (api/_v1/audit.ts).
 */
import { api } from "./api";
import { getCachedUser } from "./supabase";

type Entry =
  | { event: "login" | "kyc_submitted" }
  | { event: "login_failed"; note: string }
  | { event: "bid_accepted"; bidId: string; requestId: string };

/** Never fails what the borrower was doing, and never loses an entry silently. */
async function record(entry: Entry): Promise<void> {
  if (!(await getCachedUser())) return; // nobody's log to write in
  const { error } = await api.post("/activity", entry);
  if (error) console.error("[audit] event LOST", { event: entry.event, code: error.code });
}

export const audit = {
  login: () => record({ event: "login" }),
  loginFailed: (reason: string) => record({ event: "login_failed", note: reason.slice(0, 300) }),
  kycSubmitted: () => record({ event: "kyc_submitted" }),
  bidAccepted: (bidId: string, requestId: string) => record({ event: "bid_accepted", bidId, requestId }),
};
