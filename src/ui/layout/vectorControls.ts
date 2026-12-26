import { retryableSurface } from './LazySurfaceBoundary';

/** The controls of shapes and paths come in one file. Both are fetched before the first shape is drawn or picked, so they stand there at once. */
export const DirectSelectOptions = retryableSurface(async () => ({ default: (await import('./DirectSelectOptions')).DirectSelectOptions }), 'Anchor Options', 'inline');
export const VectorSection = retryableSurface(async () => ({ default: (await import('@/ui/panels/adjust/VectorSection')).VectorSection }), 'Shape Settings', 'inline');

export function preloadVectorControls(): void {
  void DirectSelectOptions.preload();
  void VectorSection.preload();
}
