import { REDUCED_MOTION_QUERY } from '@/ui/hooks/usePrefersReducedMotion';

/** The hook reads the preference in an effect, after the first layout effect; this reads it there too so a mount never draws. */
export function reducedMotionNow(): boolean {
  try { return typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches; } catch { return false; }
}
