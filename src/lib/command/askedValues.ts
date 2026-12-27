import type { RefinementKind } from '@/lib/selection/refinementMask';

/** Sizes are in pixels, whatever unit they were said in; `unit` is what the window shows them in. */
export type AskedValues =
  | { readonly window: 'image-size'; readonly width: number; readonly height: number; readonly unit: 'px' | '%' | 'in' | 'cm' }
  | { readonly window: 'canvas-size'; readonly unit: 'px' | '%' | 'in' | 'cm'; readonly white: boolean;
    readonly size: { readonly width: number; readonly height: number } | null; /** On every side. */ readonly margin: number | null }
  | { readonly window: 'selection'; readonly kind: RefinementKind; readonly radius: number };

/** Long enough for a window that still has to load; a window opened by hand later starts from the photo again. */
const FRESH_MS = 10_000;
let handed: { readonly values: AskedValues; readonly documentId: string; readonly at: number } | null = null;

/** The window that opens next for this photo starts with these values. The person still presses its button. */
export function handOverAskedValues(documentId: string, values: AskedValues): void {
  handed = { values, documentId, at: Date.now() };
}

/** Reading does not use the values up, because React may start a window twice; the window calls `clearAskedValues` once it stands. */
export function askedValuesFor<W extends AskedValues['window']>(window: W, documentId: string): Extract<AskedValues, { window: W }> | null {
  if (!handed || handed.values.window !== window || handed.documentId !== documentId || Date.now() - handed.at > FRESH_MS) return null;
  return handed.values as Extract<AskedValues, { window: W }>;
}

export function clearAskedValues(): void { handed = null; }
