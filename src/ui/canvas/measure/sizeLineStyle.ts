import type { SizeLineStyle } from '@/model/sizeLineIdentity';

const SIZE_LINE_STYLE_STORAGE_KEY = 'gimpshop:size-line-style:v1';

const DEFAULT_STYLE: SizeLineStyle = Object.freeze({ ends: 'bars', ink: 'dark' });

export function loadSizeLineStyle(): SizeLineStyle {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(SIZE_LINE_STYLE_STORAGE_KEY) ?? 'null') as Partial<SizeLineStyle> | null;
    return { ends: raw?.ends === 'arrows' || raw?.ends === 'dots' ? raw.ends : 'bars', ink: raw?.ink === 'light' ? 'light' : 'dark' };
  } catch { return DEFAULT_STYLE; }
}

export function saveSizeLineStyle(style: SizeLineStyle): void {
  try { globalThis.localStorage?.setItem(SIZE_LINE_STYLE_STORAGE_KEY, JSON.stringify(style)); } catch { /* storage closed */ }
}
