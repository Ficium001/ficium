/**
 * What Ficium posts on the Offers tab, written and approved in its admin site. Our server gives only what is on show now, so
 * one that has ended or was taken off never reaches the client.
 */
import { api, need } from "@/shared/lib/api";
import { publicUrl } from "@/shared/platform";
import type { OfferPost, Offers } from "../types";

export const listOffers = async (country: string): Promise<Offers> => need(await api.get<Offers>(`/offer-posts?country=${country}`));

/** The offers this client saved, last first. One that has ended may still be among them. */
export const listSaved = async (): Promise<string[]> => need(await api.get<string[]>("/offer-posts/saved"));
export async function setSaved(id: string, on: boolean): Promise<void> {
  const path = `/offer-posts/${id}/saved`;
  need(await (on ? api.post(path) : api.delete(path)));
}

// Pictures and videos only from Ficium's own media host, offers/ path: on top of the img-src and media-src rules of the page.
const MEDIA = /^https:\/\/media(-[a-z]+)?\.ficium\.net\/offers\//i;
export const safeMedia = (url: string | undefined): string | undefined => (url && MEDIA.test(url) ? url : undefined);

/** The page of its product, with the offer on top. */
export const pathOf = (o: OfferPost): string => `/products/${o.product}?offer=${o.id}`;

/** How it was shared; null when they closed the share sheet. A phone's own sheet needs no word from us, a copied link does. */
export async function share(o: OfferPost): Promise<"sheet" | "copied" | null> {
  const url = publicUrl(pathOf(o));
  try {
    if (navigator.share) { await navigator.share({ title: o.title, url }); return "sheet"; }
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return null;
  }
}
