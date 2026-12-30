/**
 * @module advisor/api/faqs
 * @description Common questions with ready answers, approved in the app admin site. They use none of the client's messages.
 * @owner Ficium Engineering
 */

import { api, need } from "@/shared/lib/api";
import type { Faq } from "../types";

export const listFaqs = async (country: string): Promise<Faq[]> => need(await api.get<Faq[] | null>(`/faqs?country=${country}`)) ?? [];

/** Counts one opened, or asked about afterwards. Totals only, and the client never waits for it. */
export function countFaq(id: string, use: "opened" | "asked"): void {
  void api.post(`/faqs/${id}/use`, { asked: use === "asked" });
}
