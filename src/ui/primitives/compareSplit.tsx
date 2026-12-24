export { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';

/** The grip's glyph on a 16-unit grid, 1.5 px strokes: a chevron each way around a centre bar. */
export function CompareGripGlyph({ hook }: Readonly<{ hook?: string }>) {
  return <svg aria-hidden="true" {...(hook ? { [hook]: 'true' } : {})} width="16" height="16" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5.5 5 2.5 8l3 3" />
    <path d="M8 4v8" />
    <path d="M10.5 5 13.5 8l-3 3" />
  </svg>;
}

