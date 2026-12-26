import type { VectorContent } from '@/model/VectorContent';

export type ColoringPageKind = 'coloring' | 'paint-by-numbers';

export type ColoringPageScope = 'whole' | 'subject';

export type ColoringPagePaperSize = 'a4' | 'letter';

export interface ColoringPageOptions {
  readonly kind: ColoringPageKind;
  /** 0 = small children (few large fields, bold lines); 100 = grown-ups (many finer fields). */
  readonly detail: number;
  /** 8..24 colors for Paint by Numbers. Ignored for plain Coloring page. */
  readonly colorCount: number;
  /** Whole photo or isolated subject on clean white paper. */
  readonly scope: ColoringPageScope;
  /** Target print paper used to size minimum readable Paint-by-Numbers fields and numbers. */
  readonly paperSize: ColoringPagePaperSize;
}

export const DEFAULT_COLORING_PAGE_OPTIONS: ColoringPageOptions = {
  kind: 'coloring',
  detail: 50,
  colorCount: 14,
  scope: 'whole',
  paperSize: 'a4',
};

export const PAINT_COLORS_MIN = 8;
export const PAINT_COLORS_MAX = 24;

export interface ColoringPageSubjectGuide {
  /** Alpha 0..255 at `width x height`, or null if no single subject was found. */
  readonly subjectAlpha: Uint8Array | null;
  /** Optional additional thing masks (from photoThings / click pick), each 0..255 at `width x height`. */
  readonly thingMasks?: readonly Uint8Array[];
  /** Optional face bounding boxes in normalized 0..1 image coordinates to protect facial features. */
  readonly faceBoxes?: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  /** True when the person explicitly clicked a thing (so its outline should be kept even in Whole photo mode). */
  readonly userPicked?: boolean;
  readonly width: number;
  readonly height: number;
}

export interface PaintPaletteEntry {
  /** 1-based number printed inside regions and on the color key. */
  readonly number: number;
  /** Lowercase `#rrggbb` paint color. */
  readonly hex: string;
  /** Plain, distinct human color name (e.g. "Warm ivory", "Forest green"). */
  readonly name: string;
  /** Share of the drawn area covered by this color, 0..1. */
  readonly areaShare: number;
}

export interface FieldNumberPlacement {
  /** 1-based palette color index. */
  readonly colorNumber: number;
  /** Center X in working-image coordinates (`0..width`). */
  readonly x: number;
  /** Center Y in working-image coordinates (`0..height`). */
  readonly y: number;
  /** Maximum inscribed circle radius in working-image pixels. */
  readonly radius: number;
  /** Suggested glyph height in working-image pixels, strictly fitting inside `radius`. */
  readonly fontSize: number;
}

export type ColoringPageQualityIssue =
  | 'too-flat'
  | 'too-dark'
  | 'too-cluttered'
  | 'too-few-shapes';

export interface ColoringPageQuality {
  readonly good: boolean;
  readonly issue: ColoringPageQualityIssue | null;
  /** Plain human message explaining why the full photo is hard to turn into a clean page. */
  readonly message: string | null;
  /** True when a clean subject was found and isolating it makes a much better page. */
  readonly offerSubjectAlone: boolean;
  /** Measured region count on the resulting page. */
  readonly regionCount: number;
  /** Measured texture clutter ratio (0..1) of the source photo. */
  readonly clutterRatio: number;
}

export interface ColoringPageResult {
  readonly kind: ColoringPageKind;
  readonly scope: ColoringPageScope;
  /** Working coordinate space dimensions (`0..width`, `0..height`) of all vector geometry. */
  readonly width: number;
  readonly height: number;
  /** Strong outer contours of things and major forms (pure `#000000`, open/closed cubic Beziers). */
  readonly outerLines: VectorContent;
  /** Thinner interior lines and chosen structural accent strokes (pure `#000000`). */
  readonly innerLines: VectorContent;
  /** Paint-by-numbers vector numeral strokes (empty for plain Coloring page). */
  readonly numberLines: VectorContent;
  /** Exact Paint-by-Numbers palette (8..24 entries for Paint by Numbers; empty for Coloring page). */
  readonly palette: readonly PaintPaletteEntry[];
  /** Number placements for crisp PDF text rendering and layout verification. */
  readonly numbers: readonly FieldNumberPlacement[];
  /** Small finished-color reference thumbnail RGBA (`referenceWidth x referenceHeight`) for Paint by Numbers. */
  readonly referenceImage: Readonly<{ width: number; height: number; rgba: Uint8Array }> | null;
  /** Quality verdict and subject-only recommendation. */
  readonly quality: ColoringPageQuality;
  /** Suggested outer line width in working px (for scaling to document/PDF). */
  readonly outerStrokeWidth: number;
  /** Suggested inner line width in working px. */
  readonly innerStrokeWidth: number;
}

export class ColoringPageCancelledError extends Error {
  constructor() {
    super('Coloring page was cancelled.');
    this.name = 'ColoringPageCancelledError';
  }
}
