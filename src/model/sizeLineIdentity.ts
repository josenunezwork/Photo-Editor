import type { Layer } from './Layer';

export const SIZE_SHAFT_PREFIX = 'size-shaft-';
export const SIZE_LINE_STYLE_STORAGE_KEY = 'gimpshop:size-line-style:v1';
export interface SizeLineStyle { readonly ends: 'bars' | 'arrows' | 'dots'; readonly ink: 'dark' | 'light' }

const DEFAULT_STYLE: SizeLineStyle = Object.freeze({ ends: 'bars', ink: 'dark' });

export const isSizeLineShape = (layer: Pick<Layer, 'vector'> | null | undefined): boolean =>
  Boolean(layer?.vector?.shapes.some((shape) => shape.id.startsWith(SIZE_SHAFT_PREFIX)));

export function loadSizeLineStyle(): SizeLineStyle {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(SIZE_LINE_STYLE_STORAGE_KEY) ?? 'null') as Partial<SizeLineStyle> | null;
    return { ends: raw?.ends === 'arrows' || raw?.ends === 'dots' ? raw.ends : 'bars', ink: raw?.ink === 'light' ? 'light' : 'dark' };
  } catch { return DEFAULT_STYLE; }
}

export function saveSizeLineStyle(style: SizeLineStyle): void {
  try { globalThis.localStorage?.setItem(SIZE_LINE_STYLE_STORAGE_KEY, JSON.stringify(style)); } catch { /* storage closed */ }
}
