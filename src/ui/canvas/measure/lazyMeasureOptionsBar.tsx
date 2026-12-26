import { Suspense } from 'react';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const Surface = retryableSurface(async () => ({ default: (await import('./MeasureOptionsBar')).MeasureOptionsBar }), 'Measure options', 'inline');
export function LazyMeasureOptionsBar() { return <Suspense fallback={null}><Surface /></Suspense>; }
