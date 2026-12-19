/**
 * @module advisor/config/palette
 * @description Accent tone → token colors used by MoveCard and AskRail.
 *   Mirrors the design tokens in src/index.css @theme (blue/violet/warn/good).
 * @owner Ficium Engineering
 */

import type { Tone } from '../types'

/** Foreground hex for icons, tags and stats. */
export const TONE_TEXT: Record<Tone, string> = {
  blue:   'var(--color-brand-cta-1)',
  violet: 'var(--color-brand-cta-2)',
  warn:   'var(--color-warning)',
  good:   'var(--color-success)',
}

/** Soft tinted background for icon chips. */
export const TONE_SOFT: Record<Tone, string> = {
  blue:   'var(--color-info-soft)',
  violet: 'var(--color-primary-soft)',
  warn:   'var(--color-warning-soft)',
  good:   'var(--color-success-soft)',
}
