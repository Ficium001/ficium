/** @module requests/catalog/colors — the colours an admin can choose for a product. */

/**
 * Colour names an admin can pick; each maps to design-token classes (src/index.css),
 * written out so Tailwind sees them. The names are what the admin DB accepts.
 */
export const COLORS = {
  ficium:  { color: "text-ficium",         iconBg: "bg-ficium/10"      },
  violet:  { color: "text-brand-cta-2",    iconBg: "bg-primary-soft"   },
  amber:   { color: "text-warning-strong", iconBg: "bg-warning-soft"   },
  emerald: { color: "text-success-strong", iconBg: "bg-success-soft"   },
  green:   { color: "text-success-strong", iconBg: "bg-success-soft"   },
  sky:     { color: "text-info-strong",    iconBg: "bg-info-soft"      },
  indigo:  { color: "text-primary",        iconBg: "bg-primary-soft"   },
  pink:    { color: "text-highlight",      iconBg: "bg-highlight-soft" },
  orange:  { color: "text-warning-strong", iconBg: "bg-warning-soft"   },
  red:     { color: "text-danger-strong",  iconBg: "bg-danger-soft"    },
  teal:    { color: "text-success-strong", iconBg: "bg-success-soft"   },
  cyan:    { color: "text-info-strong",    iconBg: "bg-info-soft"      },
  lime:    { color: "text-success-strong", iconBg: "bg-success-soft"   },
} as const;
