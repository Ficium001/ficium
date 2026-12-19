/**
 * A colour at reduced opacity, for any colour value: a token such as
 * "var(--color-chart-1)" or a literal. Replaces the old `${hex}22` trick,
 * which only worked on hex strings.
 */
export const alpha = (colour: string, percent: number): string =>
  `color-mix(in srgb, ${colour} ${percent}%, transparent)`;
