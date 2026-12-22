import { lazy, Suspense, type ComponentType } from 'react';

/** Every spot illustration, named for the moment it shows (docs/DESIGN_SYSTEM.md, "Empty, first-run and result moments"). */
export type SpotName =
  | 'photoDrop' | 'photoSet' | 'projectFolder' | 'searchMiss' | 'recents' | 'historySteps' | 'requests' | 'layers'
  | 'adjust' | 'looks' | 'selection' | 'guides' | 'setDone' | 'exported' | 'archive' | 'deleted';

/** Width in px; the height is three quarters of it. Page, dialog, dock panel, beside a result. */
export type SpotSize = 120 | 96 | 72 | 64;

// A drawing that cannot load is only a missing drawing: never let it reach LazyBoundary, which replaces the editor.
const SpotArt = lazy<ComponentType<{ name: SpotName; size: SpotSize }>>(() => import('./spots-lazy/spotArt').catch(() => ({ default: () => null })));

/** A spot illustration. Its space is held from the first frame, so the line under it never moves when the drawing arrives. */
export function Spot({ name, size = 96, className = 'text-secondary' }: { name: SpotName; size?: SpotSize; className?: string }) {
  return (
    <span aria-hidden="true" className={`block shrink-0 ${className}`} data-spot={name} style={{ height: size * 0.75, width: size }}>
      <Suspense fallback={null}><SpotArt name={name} size={size} /></Suspense>
    </span>
  );
}
