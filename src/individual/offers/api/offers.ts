/**
 * What Ficium posts on the Offers tab, written and approved in its admin site. Our server gives only what is on show now, so
 * one that has ended or was taken off never reaches the client.
 */
import { api, need } from "@/shared/lib/api";
import { publicUrl } from "@/shared/platform";
import type { OfferPost, Offers } from "../types";

export const listOffers = async (country: string): Promise<Offers> => need(await api.get<Offers>(`/offer-posts?country=${country}`));

/** Counts one opened. Totals only, and the client never waits for it. */
export function countOpened(id: string): void {
  void api.post(`/offer-posts/${id}/opened`);
}

// Pictures only from Ficium's own media host, offers/ path: on top of the img-src rule of the page.
const IMAGE = /^https:\/\/media(-[a-z]+)?\.ficium\.net\/offers\//i;
export const safeImage = (url: string | undefined): string | undefined => (url && IMAGE.test(url) ? url : undefined);

/** The page of its product, with the offer on top. */
export const pathOf = (o: OfferPost): string => `/products/${o.product}?offer=${o.id}`;

/** True when a link was copied: a phone's own share sheet needs no word from us. */
export async function share(o: OfferPost): Promise<boolean> {
  const url = publicUrl(pathOf(o));
  try {
    if (navigator.share) { await navigator.share({ title: o.title, url }); return false; }
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false; // closed the share sheet
  }
}
