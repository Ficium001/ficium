import { api, need } from "@/shared/lib/api";
import type { LoanTrackerResponse } from "../types/tracker";

/** The bank's steps for this deal. Null when it shares none. */
export const fetchLoanTracker = async (requestId: string): Promise<LoanTrackerResponse | null> =>
  need(await api.route<LoanTrackerResponse | null>("GET", `/api/request-actions?action=tracker&requestId=${encodeURIComponent(requestId)}`));
