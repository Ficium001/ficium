import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronUp, ArrowRight } from "lucide-react";
import { NEWS_CATEGORY_COLORS, NEWS_CATEGORY_BG } from "../config/tickers";
import type { StoryItem, StoryMode } from "../types";
import { locale } from "@/shared/settings/home";

// ─────────────────────────────────────────────────────────────────────────────
// StoriesGrid — 2-column grid of expandable story cards.
// Each card flips between everyday and finance mode based on StoryModeToggle.
// Responsive: single column on mobile.
// ─────────────────────────────────────────────────────────────────────────────

interface Props {
  stories: StoryItem[];
  mode:    StoryMode;
}

export function StoriesGrid({ stories, mode }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const toggle = (id: string) =>
    setExpandedId((prev) => (prev === id ? null : id));

  if (!stories.length) return null;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {stories.map((s) => {
        const content  = mode === "everyday" ? s.everyday : s.finance;
        const isOpen   = expandedId === s.id;
        const tagColor = NEWS_CATEGORY_COLORS[s.category] ?? "var(--color-fg-muted)";
        const tagBg    = NEWS_CATEGORY_BG[s.category]    ?? "var(--color-surface)";

        return (
          <button
            key={s.id}
            onClick={() => toggle(s.id)}
            aria-expanded={isOpen}
            className={[
              "w-full text-left bg-white rounded-2xl border transition-all",
              isOpen
                ? "border-ficium/30 shadow-[0_0_0_2px_color-mix(in_srgb,var(--color-primary)_8%,transparent)]"
                : "border-ink/6 hover:border-ink/[0.14]",
            ].join(" ")}
          >
            <div className="p-4">
              {/* Header */}
              <div className="flex items-start gap-3 mb-0">
                <span className="text-2xl shrink-0 mt-0.5" aria-hidden="true">
                  {s.emoji}
                </span>
                <div className="flex-1 min-w-0">
                  <span
                    className="inline-block text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full mb-2"
                    style={{ background: tagBg, color: tagColor }}
                  >
                    {s.category}
                  </span>
                  <p
                    className={[
                      "text-ink leading-snug",
                      mode === "everyday"
                        ? "text-[14px] font-semibold"
                        : "text-[12px] font-medium tabular-nums",
                    ].join(" ")}
                  >
                    {content.headline}
                  </p>
                </div>
              </div>

              {/* Expanded body */}
              {isOpen && (
                <div className="mt-3 pt-3 border-t border-ink/6 space-y-2">
                  <p className="text-[12px] text-muted leading-relaxed">
                    {content.plain}
                  </p>
                  {content.detail && (
                    <p className="text-[12px] text-ink/80 leading-relaxed">
                      {content.detail}
                    </p>
                  )}
                  {s.generatedAt && (
                    <p className="text-[10px] text-muted/60 uppercase tracking-wide">
                      Updated {s.generatedAt.toLocaleDateString(locale(), { day: "numeric", month: "short" })}
                    </p>
                  )}
                  {s.relatedCTA && (
                    <Link
                      to="/requests/new"
                      onClick={(e) => e.stopPropagation()}
                      className="mt-3 inline-flex items-center gap-1.5 text-[12px] font-bold text-ficium hover:text-ficium-deep transition-colors"
                    >
                      Post a Request on Ficium <ArrowRight size={12} />
                    </Link>
                  )}
                </div>
              )}

              {/* Expand hint */}
              <div className="flex items-center gap-1 mt-2.5 text-[11px] text-muted/60">
                {isOpen
                  ? <><ChevronUp size={11} /> Tap to close</>
                  : <><ChevronDown size={11} /> Tap to read more</>
                }
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
