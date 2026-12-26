import type { Point } from '@/model/types';

/** Four document-space corners in TL, TR, BR, BL order. */
export type Quad4 = readonly [Point, Point, Point, Point];

export interface PixelBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface StrokeExtractionResult {
  readonly found: boolean;
  /** Document-space bounding rect of the extraction crop. */
  readonly rect: PixelBox;
  /** Crop-local binary mask (255 = core stroke). */
  readonly core: Uint8Array;
  /** Crop-local feathered fill mask (0..255): only strokes + thin edge. */
  readonly fillMask: Uint8Array;
  readonly inkHex: string;
  readonly inkRgb: readonly [number, number, number];
  readonly inkLab: readonly [number, number, number];
  readonly contrastDe: number;
  readonly strokeDepthPx: number;
  readonly corePixels: number;
  readonly maskPixels: number;
}

export interface WordStyleReading {
  readonly found: boolean;
  /** Baseline angle in radians (0 = horizontal, positive = clockwise). */
  readonly angleRad: number;
  /** Center of the text's baseline in document pixels. */
  readonly baselineCenter: Point;
  /** Horizontal span of the old letters along the baseline, in pixels. */
  readonly baselineSpanPx: number;
  /** Height of capital letters (or dominant letter height) above the baseline, in pixels. */
  readonly capHeightPx: number;
  /** Relative baseline position inside the box's vertical axis (0 = top edge, 1 = bottom edge). */
  readonly baselineFraction: number;
  /** Sampled from the medial interior of the strokes, never their anti-aliased edges. */
  readonly inkHex: string;
  readonly inkRgb: readonly [number, number, number];
  readonly strokeWidthPx: number;
  /** strokeWidthPx / capHeightPx. */
  readonly weightRatio: number;
  /** Closest standard CSS weight (300..900). */
  readonly fontWeight: number;
  /** 0 = clean sans-serif, 1 = strong serif. */
  readonly serifScore: number;
  readonly hasSerifs: boolean;
  /** Median glyph width / capHeightPx. */
  readonly widthRatio: number;
  /** CSS fontStretch percentage (75..115). */
  readonly fontStretch: number;
  readonly monoScore: number;
  readonly isMonospace: boolean;
  readonly italicScore: number;
  readonly isItalic: boolean;
  readonly scriptScore: number;
  readonly isAllCaps: boolean;
  /** Additional Gaussian softness sigma (px) beyond crisp Canvas2D text. */
  readonly blurSigmaPx: number;
  /** Matched film-grain shader intensity (0..0.85). */
  readonly grainIntensity: number;
  /** Matched film-grain cell size (1..2.5). */
  readonly grainSize: number;
  readonly grainMonochrome: boolean;
  /** Tight baseline-aligned box around the detected letters in document coordinates. */
  readonly tightQuad: Quad4;
  readonly glyphCount: number;
}

export interface FontMatchCandidate {
  readonly id: string;
  readonly family: string;
  readonly label: string;
  readonly value: string;
  readonly group: string;
  readonly fontWeight: number;
  readonly fontStretch: number;
  readonly italic: boolean;
  readonly distance: number;
}

export interface LineFindResult {
  readonly found: boolean;
  readonly quad: Quad4 | null;
  /** True when chained glyphs touched the crop edge so a wider crop may capture more words. */
  readonly touchedEdge: boolean;
  readonly glyphCount: number;
}

export interface WordAnalysisResult {
  readonly stroke: StrokeExtractionResult;
  readonly style: WordStyleReading;
}
