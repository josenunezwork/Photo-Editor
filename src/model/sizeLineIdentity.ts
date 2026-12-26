import type { Layer } from './Layer';

export const SIZE_SHAFT_PREFIX = 'size-shaft-';
export interface SizeLineStyle { readonly ends: 'bars' | 'arrows' | 'dots'; readonly ink: 'dark' | 'light' }

export const isSizeLineShape = (layer: Pick<Layer, 'vector'> | null | undefined): boolean =>
  Boolean(layer?.vector?.shapes.some((shape) => shape.id.startsWith(SIZE_SHAFT_PREFIX)));
