import { lazy, Suspense, type ComponentType } from 'react';

export interface StartMoonProps {
  /** Files over the window: still held, or just let go. */
  files?: 'held' | 'letGo';
  size: number;
}

// As in Spot: a drawing that cannot load is only a missing drawing.
const Art = lazy<ComponentType<StartMoonProps>>(() => import('@/ui/primitives/spots-lazy/startMoonArt').catch(() => ({ default: () => null })));

/**
 * The logo as the door that photos go in through. At rest only the door is bright. While files are held over the window the
 * arches light up one after another, from the upper tip round to the lower one; when the files are let go, the door grows.
 */
export function StartMoon({ files, size }: StartMoonProps) {
  return (
    <span aria-hidden="true" className="block shrink-0 text-primary" data-start-moon={files ?? 'rest'} style={{ height: size, width: size }}>
      <Suspense fallback={null}><Art files={files} size={size} /></Suspense>
    </span>
  );
}
