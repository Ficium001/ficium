/**
 * @module requests/catalog/useCatalog
 * The product catalogue as set in the admin site, or the built-in one when it
 * can't be read or isn't valid. Never throws, never
 * leaves the borrower without products.
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/lib/api";
import { DEFAULT_CATALOG } from "./defaults";
import { parseCatalog, type Catalog, type CatalogProduct } from "./types";

async function fetchCatalog(): Promise<Catalog> {
  return parseCatalog((await api.get("/catalogue")).data) ?? DEFAULT_CATALOG;
}

export function useCatalog(): { catalog: Catalog; loading: boolean } {
  const q = useQuery({ queryKey: ["product-catalog"], queryFn: fetchCatalog, staleTime: 5 * 60_000 });
  return { catalog: q.data ?? DEFAULT_CATALOG, loading: q.isLoading };
}

/** The products a borrower is offered, in order. */
export const offered = (c: Catalog): CatalogProduct[] => c.products.filter(p => p.active);

/** The product a link word (?type=vehicle) or code opens, if it is offered. */
export function productForLink(c: Catalog, word: string): CatalogProduct | undefined {
  return offered(c).find(p => p.code === word || p.aliases.includes(word))
      ?? offered(c).find(p => p.productType === word);
}
