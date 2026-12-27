import type { VectorContent } from '@/model/VectorContent';

export type PaintByNumbersScope = 'whole' | 'subject';
export type PaintByNumbersPaperSize = 'a4' | 'letter';

export interface PaintByNumbersOptions {
  readonly detail: number; readonly colorCount: number;
  readonly scope: PaintByNumbersScope; readonly paperSize: PaintByNumbersPaperSize;
}

export const DEFAULT_PAINT_BY_NUMBERS_OPTIONS: PaintByNumbersOptions = {
  detail: 50, colorCount: 14, scope: 'whole', paperSize: 'a4',
};
export const PAINT_COLORS_MIN = 8;
export const PAINT_COLORS_MAX = 24;

export interface PaintByNumbersSubjectGuide {
  readonly subjectAlpha: Uint8Array | null;
  readonly faceBoxes?: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  readonly userPicked?: boolean; readonly width: number; readonly height: number;
}
export interface PaintPaletteEntry { readonly number: number; readonly hex: string; readonly name: string; readonly areaShare: number }
export interface FieldNumberPlacement { readonly colorNumber: number; readonly x: number; readonly y: number; readonly radius: number; readonly fontSize: number }
export interface PaintByNumbersQuality { readonly good: boolean; readonly message: string | null; readonly offerSubjectAlone: boolean; readonly regionCount: number }

export interface PaintByNumbersResult {
  readonly scope: PaintByNumbersScope; readonly width: number; readonly height: number;
  readonly hasSubject: boolean; readonly outerLines: VectorContent; readonly innerLines: VectorContent; readonly filledLines?: VectorContent; readonly numberLines: VectorContent;
  readonly palette: readonly PaintPaletteEntry[]; readonly numbers: readonly FieldNumberPlacement[];
  readonly referenceImage: Readonly<{ width: number; height: number; rgba: Uint8Array }> | null;
  readonly quality: PaintByNumbersQuality; readonly outerStrokeWidth: number; readonly innerStrokeWidth: number;
}

export class PaintByNumbersCancelledError extends Error {
  constructor() { super('Paint by Numbers was cancelled.'); this.name = 'PaintByNumbersCancelledError'; }
}
