import { Suspense } from 'react';

import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

/** Only re-exports: Measure's options row loads on first pick of Measure, never with the shell. */
const MeasureOptionsBarSurface = retryableSurface(
  async () => ({ default: (await import('./MeasureOptionsBar')).MeasureOptionsBar }),
  'Measure options',
  'inline',
);

export function LazyMeasureOptionsBar() {
  return <Suspense fallback={null}><MeasureOptionsBarSurface /></Suspense>;
}
