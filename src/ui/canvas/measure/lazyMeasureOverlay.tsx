import { Suspense } from 'react';
import type { Viewport } from '@/model/EditorValueTypes';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

const Surface = retryableSurface(async () => ({ default: (await import('./MeasureOverlay')).MeasureOverlay }), 'Measure', 'inline');
export function LazyMeasureOverlay({ viewport }: { readonly viewport: Viewport }) { return <Suspense fallback={null}><Surface viewport={viewport} /></Suspense>; }
