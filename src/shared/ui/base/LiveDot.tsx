/** A dot for something that is live: a ring spreads out from it. Set its size and colour with `className`. */
export function LiveDot({ className = '' }: { className?: string }) {
  return (
    <span className={`relative inline-block shrink-0 rounded-full ${className}`} aria-hidden>
      <span className='absolute inset-0 rounded-full bg-inherit motion-safe:animate-spread' />
    </span>
  )
}
