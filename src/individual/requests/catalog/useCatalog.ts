/**
 * @module requests/catalog/useCatalog
 * The product catalogue as set in the admin site, or the built-in one when it
 * can't be read or isn't valid. Never throws, never
 * leaves the borrower without products.
 */
import { useQuery } from "@tanstack/react-query";
import { groups } from "@ficium/contract/schemas/catalogs/product-groups.v1.json";
import { api } from "@/shared/lib/api";
import { DEFAULT_CATALOG } from "./defaults";
import { useHome } from "@/shared/settings/home";
import type { Catalog, CatalogProduct } from "./types";

/** Ours is Mauritius's: its products and limits mean nothing elsewhere. */
const fallback = (country: string): Catalog => (country === "MU" ? DEFAULT_CATALOG : { ...DEFAULT_CATALOG, products: [] });

async function fetchCatalog(country: string): Promise<Catalog> {
  const { data } = await api.get(`/catalogue?country=${country}`);
  // The checker comes after the first paint: Home shows its tiles without waiting for it.
  const { parseCatalog } = await import("./types");
  return parseCatalog(data) ?? fallback(country);
}

export function useCatalog(): { catalog: Catalog; loading: boolean } {
  const { country } = useHome();
  const q = useQuery({ queryKey: ["product-catalog", country], queryFn: () => fetchCatalog(country), staleTime: 5 * 60_000 });
  return { catalog: q.data ?? fallback(country), loading: q.isLoading };
}

/** The products a borrower is offered, in order. */
export const offered = (c: Catalog): CatalogProduct[] => c.products.filter(p => p.active);

/** What a client does with it: borrow, save or invest. The contract with the banks' side decides, not this app. */
type Group = keyof typeof groups;
export const inGroup = (group: Group) => (p: CatalogProduct): boolean => groups[group].includes(p.productType);

/** The product a link word (?type=vehicle) or code opens, if it is offered. */
export function productForLink(c: Catalog, word: string): CatalogProduct | undefined {
  return offered(c).find(p => p.code === word || p.aliases.includes(word))
      ?? offered(c).find(p => p.productType === word);
}
