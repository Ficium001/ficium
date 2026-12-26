/**
 * What a client can ask for, on Home. Every tile is a product of the catalogue (admin site, Products), so its name,
 * words and picture are the ones the product has, and it opens that product. No promises and no rates: only a bank's
 * offer has one.
 */
import { Link } from "react-router-dom";
import { ArrowRight, Compass } from "lucide-react";
import { COLORS } from "@/individual/requests/catalog/colors";
import { PRODUCT_ICONS } from "@/individual/requests/catalog/icons";
import type { CatalogProduct } from "@/individual/requests/catalog/types";
import { inGroup, offered, useCatalog } from "@/individual/requests/catalog/useCatalog";

/** One product. `tinted` fills the card with its colour, as savings and investments have. */
function Tile({ product: p, tinted = false }: { product: CatalogProduct; tinted?: boolean }) {
  const Icon = PRODUCT_ICONS[p.icon];
  const { color, iconBg } = COLORS[p.color];
  return (
    <Link to={`/products/${p.code}`}
      className={`flex flex-col items-start rounded-[18px] p-4 h-full no-underline border transition-all hover:-translate-y-0.5 ${
        tinted ? `${iconBg} border-transparent` : "bg-white border-line hover:shadow-card"}`}>
      <span aria-hidden className={`w-12 h-12 rounded-full grid place-items-center mb-3 ${tinted ? "bg-white" : iconBg}`}><Icon size={22} className={color} /></span>
      <span className={`text-[13px] font-bold leading-snug mb-1 ${tinted ? color : "bg-brand bg-clip-text text-transparent"}`}>{p.label}</span>
      <span className={`text-[12px] leading-snug mb-3 flex-1 ${tinted ? "text-fg-2" : "text-muted"}`}>{p.hint}</span>
      <span aria-hidden className={`text-[12px] font-bold ${tinted ? color : "bg-brand bg-clip-text text-transparent"}`}>Explore →</span>
    </Link>
  );
}

function Tiles({ title, products, columns, tinted }: { title: string; products: CatalogProduct[]; columns: string; tinted?: boolean }) {
  if (products.length === 0) return null;
  return (
    <div>
      <h3 className="text-[11px] font-bold text-muted uppercase tracking-widest mb-3">{title}</h3>
      <div className={`grid grid-cols-2 gap-3 ${columns}`}>{products.map((p) => <Tile key={p.code} product={p} tinted={tinted} />)}</div>
    </div>
  );
}

export function WhatAreYouPlanningSection() {
  const { catalog } = useCatalog();
  const all = offered(catalog);
  const chosen = all.filter((p) => p.home);
  const tiles = chosen.length ? chosen : all; // none chosen in the admin site: all of them, never an empty Home
  const [borrow, save, invest] = (["borrow", "save", "invest"] as const).map((g) => tiles.filter(inGroup(g)));

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5">
        <div className="flex items-start justify-between mb-1">
          <h2 className="font-display text-[18px] sm:text-[20px] font-bold text-ink leading-tight">
            Providers compete <span className="text-ficium">for you</span>
          </h2>
          <Link to="/requests" className="text-[12px] sm:text-[13px] text-muted font-semibold no-underline hover:text-ink shrink-0 ml-4">
            View all →
          </Link>
        </div>
        <p className="text-[13px] text-muted mb-4">Choose what you need. Providers review it and send you their offers.</p>
        <Tiles title="Financing" products={borrow} columns="sm:grid-cols-3 lg:grid-cols-6" />
      </div>

      <div className="bg-white rounded-[22px] border border-ink/6 shadow-card p-5">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4">
          <Tiles title="Save & Earn" products={save} columns="" tinted />
          <Tiles title="Invest" products={invest} columns="sm:grid-cols-4" tinted />
        </div>

        {catalog.quiz.enabled && (
          <Link to="/requests/new?quiz=1" className="flex items-center gap-3 rounded-2xl px-4 py-3.5 mt-4 no-underline bg-brand-soft border border-ficium/15 hover:border-ficium/30 transition-all">
            <span aria-hidden className="w-9 h-9 rounded-xl bg-white grid place-items-center shrink-0 shadow-sm"><Compass size={18} className="text-ficium" /></span>
            <span className="flex-1">
              <span className="block text-[13px] font-bold text-ink">Don't know where to invest or save, or what mix suits you?</span>
              <span className="block text-[11px] text-muted">Answer {catalog.quiz.questions.length} quick questions and we'll point you to the right options</span>
            </span>
            <ArrowRight size={15} aria-hidden className="text-ficium shrink-0" />
          </Link>
        )}
      </div>
    </div>
  );
}
