/**
 * @component AssistantMark
 * @description
 *   The AI assistant's icon: a small bot face with a spark for an antenna, on the
 *   brand gradient. Used wherever the assistant appears (hero, chat avatar, the
 *   raised nav tab), so restyling here restyles everywhere.
 *
 *   The spark twinkles and the eyes blink now and then, unless the device asks for
 *   less motion.
 *
 *   <AssistantMark size={44} glow />        — nav (with depth + glow)
 *   <AssistantMark size={38} />             — chat avatar
 *   <AssistantMark size={52} glow pulse />  — focal identity (animated ring)
 *
 * @owner Ficium Engineering
 */

export function AssistantMark({
  size = 44,
  glow = false,
  pulse = false,
  className = '',
}: {
  /** Rendered square size in px. */
  size?: number
  /** Adds outer brand glow — use on the hero and nav. */
  glow?: boolean
  /** Adds an animated pulse ring — use for the focal/live identity. */
  pulse?: boolean
  className?: string
}) {
  const borderRadius = Math.round(size * 0.34)
  const glyph = Math.round(size * 0.68)

  return (
    <span
      className={`relative inline-grid place-items-center shrink-0 bg-mark text-white ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius,
        boxShadow: glow
          ? 'inset 0 1px 0 color-mix(in srgb, white 30%, transparent), 0 10px 24px -6px color-mix(in srgb, var(--color-brand-3) 60%, transparent)'
          : 'inset 0 1px 0 color-mix(in srgb, white 30%, transparent)',
      }}
      aria-hidden
    >
      <svg width={glyph} height={glyph} viewBox='0 0 24 24' fill='none'>
        {/* spark */}
        <path
          className='origin-center [transform-box:fill-box] motion-safe:animate-twinkle'
          d='M12 .8 L13.1 3.4 L15.7 4.5 L13.1 5.6 L12 8.2 L10.9 5.6 L8.3 4.5 L10.9 3.4 Z'
          fill='currentColor'
        />
        {/* ears, head */}
        <path d='M2.4 14.2 V17.2 M21.6 14.2 V17.2' stroke='currentColor' strokeWidth='1.9' strokeLinecap='round' />
        <rect x='4.6' y='9.6' width='14.8' height='12.2' rx='4.6' fill='currentColor' />
        {/* face */}
        <g fill='var(--color-brand-deep)' className='origin-center [transform-box:fill-box] motion-safe:animate-blink'>
          <rect x='8' y='13' width='2.3' height='3.4' rx='1.15' />
          <rect x='13.7' y='13' width='2.3' height='3.4' rx='1.15' />
        </g>
        <path d='M9.9 18.3 Q12 19.8 14.1 18.3' stroke='var(--color-brand-deep)' strokeWidth='1.3' strokeLinecap='round' />
      </svg>
      {pulse && (
        <span
          className='absolute inset-0 border-2 border-brand-magenta motion-reduce:hidden animate-halo'
          style={{ borderRadius }}
        />
      )}
    </span>
  )
}
