import type { VectorContent } from '@/model/VectorContent';

export type ColoringPageKind = 'coloring' | 'paint-by-numbers';
export type ColoringPageScope = 'whole' | 'subject';
export type ColoringPagePaperSize = 'a4' | 'letter';

export interface ColoringPageOptions {
  readonly kind: ColoringPageKind; readonly detail: number; readonly colorCount: number;
  readonly scope: ColoringPageScope; readonly paperSize: ColoringPagePaperSize;
}

export const DEFAULT_COLORING_PAGE_OPTIONS: ColoringPageOptions = {
  kind: 'coloring', detail: 50, colorCount: 14, scope: 'whole', paperSize: 'a4',
};
export const PAINT_COLORS_MIN = 8;
export const PAINT_COLORS_MAX = 24;

export interface ColoringPageSubjectGuide {
  readonly subjectAlpha: Uint8Array | null;
  readonly thingAlphas?: readonly Uint8Array[];
  readonly isPersonSubject?: boolean;
  readonly faceBoxes?: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  readonly userPicked?: boolean; readonly width: number; readonly height: number;
}
export interface PaintPaletteEntry { readonly number: number; readonly hex: string; readonly name: string; readonly areaShare: number }
export interface FieldNumberPlacement { readonly colorNumber: number; readonly x: number; readonly y: number; readonly radius: number; readonly fontSize: number }
export interface ColoringPageQuality { readonly good: boolean; readonly message: string | null; readonly offerSubjectAlone: boolean; readonly regionCount: number }

export interface ColoringPageResult {
  readonly kind: ColoringPageKind; readonly scope: ColoringPageScope; readonly width: number; readonly height: number;
  readonly hasSubject: boolean; readonly outerLines: VectorContent; readonly innerLines: VectorContent; readonly numberLines: VectorContent;
  readonly palette: readonly PaintPaletteEntry[]; readonly numbers: readonly FieldNumberPlacement[];
  readonly referenceImage: Readonly<{ width: number; height: number; rgba: Uint8Array }> | null;
  readonly quality: ColoringPageQuality; readonly outerStrokeWidth: number; readonly innerStrokeWidth: number;
}

export class ColoringPageCancelledError extends Error {
  constructor() { super('Coloring page was cancelled.'); this.name = 'ColoringPageCancelledError'; }
}
