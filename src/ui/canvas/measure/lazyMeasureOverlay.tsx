import { Suspense } from 'react';

import type { Viewport } from '@/model/EditorValueTypes';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

/** Only re-exports: the Measure tool's overlay loads when a person first picks Measure, never with the canvas. */
const MeasureOverlaySurface = retryableSurface(async () => ({ default: (await import('./MeasureOverlay')).MeasureOverlay }), 'Measure', 'inline');

export function LazyMeasureOverlay({ viewport }: { readonly viewport: Viewport }) {
  return <Suspense fallback={null}><MeasureOverlaySurface viewport={viewport} /></Suspense>;
}
