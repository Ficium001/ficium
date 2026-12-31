/** Which offers fit the client's pay, and the rest. Nothing is hidden for not fitting. */
import type { CatalogProduct } from "@/individual/requests/catalog/types";
import { payCheck, type Income, type PayCheck } from "@/individual/requests/income/income";
import type { OfferPost } from "../types";

export interface Listed { post: OfferPost; product: CatalogProduct; /** Null: not held against the pay, or we don't know it. */ pay: PayCheck | null }

/** `products`: those on offer. A post of any other would open nothing, so it is left out. */
export function sortOffers(posts: OfferPost[], products: CatalogProduct[], income: Income | undefined): { fits: Listed[]; others: Listed[] } {
  const all = posts.flatMap((post): Listed[] => {
    const product = products.find((p) => p.code === post.product);
    return product ? [{ post, product, pay: post.amount && post.term ? payCheck(product, post.amount, post.term, income) : null }] : [];
  });
  return { fits: all.filter((o) => o.pay?.fits), others: all.filter((o) => !o.pay?.fits) };
}
