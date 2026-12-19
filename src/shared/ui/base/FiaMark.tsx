/**
 * @component FiaMark
 * @description
 *   Fia's identity mark — the AI relationship manager's "logo": a dark
 *   ink chip with a gradient spark. Used wherever Fia appears (advisor
 *   hero, chat avatar, the raised nav tab) so the brand reads consistently.
 *
 *   Single source of truth for the mark's look — restyle here, everywhere
 *   follows. `useId` keeps the gradient unique when several render at once.
 *
 *   <FiaMark size={44} glow />        — hero / nav (with depth + glow)
 *   <FiaMark size={38} />             — chat avatar
 *   <FiaMark size={52} glow pulse />  — focal identity (animated ring)
 *
 * @owner Ficium Engineering
 */

import { useId } from 'react'

export function FiaMark({
  size = 44,
  radius,
  glow = false,
  pulse = false,
  className = '',
}: {
  /** Rendered square size in px. */
  size?: number
  /** Corner radius in px. Defaults to ~34% of size (rounded square). */
  radius?: number
  /** Adds outer brand glow — use on the hero and nav. */
  glow?: boolean
  /** Adds an animated pulse ring — use for the focal/live identity. */
  pulse?: boolean
  className?: string
}) {
  const uid = useId().replace(/[:]/g, '')
  const r = radius ?? Math.round(size * 0.34)
  const glyph = Math.round(size * 0.5)

  return (
    <span
      className={`relative inline-grid place-items-center shrink-0 bg-mark ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: r,
        boxShadow: glow
          ? 'inset 0 0 0 1px color-mix(in srgb, var(--color-brand-cta-2) 55%, transparent), 0 10px 24px -6px color-mix(in srgb, var(--color-brand-3) 55%, transparent)'
          : 'inset 0 0 0 1px color-mix(in srgb, var(--color-brand-cta-2) 50%, transparent)',
      }}
      aria-hidden
    >
      <svg width={glyph} height={glyph} viewBox='0 0 24 24' fill='none'>
        <defs>
          <linearGradient id={`fm-${uid}`} x1='0' y1='0' x2='24' y2='24' gradientUnits='userSpaceOnUse'>
            <stop offset='0' style={{ stopColor: "var(--color-brand-sky)" }} />
            <stop offset='0.5' style={{ stopColor: "var(--color-brand-violet)" }} />
            <stop offset='1' style={{ stopColor: "var(--color-brand-pink)" }} />
          </linearGradient>
        </defs>
        <path
          d='M 12 3 L 13.9 8.1 L 19 10 L 13.9 11.9 L 12 17 L 10.1 11.9 L 5 10 L 10.1 8.1 Z'
          stroke={`url(#fm-${uid})`}
          strokeWidth='2'
          strokeLinejoin='round'
        />
      </svg>
      {pulse && (
        <span
          className='absolute inset-0 motion-safe:animate-pulse-ring'
          style={{ borderRadius: r }}
        />
      )}
    </span>
  )
}

