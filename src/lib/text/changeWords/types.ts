import type { Point } from '@/model/types';
import type { InkShape } from './glyphShapes';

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
  /** Crop-local share of ink in each pixel of the strokes and their soft edge: 1 is the middle of a stroke. */
  readonly tone: Float32Array;
  /** Crop-local feathered fill mask (0..255): only strokes + thin edge. */
  readonly fillMask: Uint8Array;
  readonly inkHex: string;
  /** The color right beside the strokes. */
  readonly groundHex: string;
  /** How many times as far from the ground as `inkHex` the strongest ink lies. */
  readonly inkReach: number;
  /** How much of the ground's light and dark shows in the ink: a print lets it through, thick paint does not. */
  readonly inkThrough: number;
  readonly inkRgb: readonly [number, number, number];
  readonly inkLab: readonly [number, number, number];
  readonly contrastDe: number;
  readonly strokeDepthPx: number;
  readonly corePixels: number;
  readonly maskPixels: number;
}

export interface WordStyleReading {
  /** Baseline angle in radians (0 = horizontal, positive = clockwise). */
  readonly angleRad: number;
  /** Center of the text's baseline in document pixels. */
  readonly baselineCenter: Point;
  /** Height of the tall letters above the baseline, in pixels. */
  readonly capHeightPx: number;
  /** Relative baseline position inside the box's vertical axis (0 = top edge, 1 = bottom edge). */
  readonly baselineFraction: number;
  /** The color of the ink: from the middle of the strokes, never their edges. */
  readonly inkHex: string;
  /** The color right beside the strokes. */
  readonly groundHex: string;
  /** How many times as far from the ground as `inkHex` the strongest ink lies: thin soft strokes are paler than their ink. */
  readonly inkReach: number;
  /** How much of the ground's light and dark shows in the ink, 0 for none. */
  readonly inkThrough: number;
  /** The old letters as shapes, to find the nearest fonts with. */
  readonly glyphs: readonly InkShape[];
  /** How soft the edges of these shapes are, in pixels, as the sigma of a blur. */
  readonly glyphSoftnessPx: number;
  /** Additional Gaussian softness sigma (px) beyond crisp Canvas2D text. */
  readonly blurSigmaPx: number;
  /** Matched film-grain shader intensity (0..0.85). */
  readonly grainIntensity: number;
  /** Matched film-grain cell size (1..2.5). */
  readonly grainSize: number;
  readonly grainMonochrome: boolean;
  /** Tight baseline-aligned box around the detected letters in document coordinates. */
  readonly tightQuad: Quad4;
}

/** A font the app offers. */
export interface FontOption {
  readonly id: string;
  readonly family: string;
  readonly label: string;
  /** CSS font family list. */
  readonly value: string;
  readonly handwriting: boolean;
}

/** One of the nearest fonts, set the way the old words were set. */
export interface FontMatchCandidate extends FontOption {
  readonly fontWeight: number;
  readonly italic: boolean;
  /** Font size of the old words in this font, in document pixels. */
  readonly sizePx: number;
  /** How far below the measured baseline the old letters stand, in document pixels. */
  readonly baselineShiftPx: number;
  /** Space added between the old letters, in parts of the font size. */
  readonly tracking: number;
}

export interface FontMatches {
  /** Nearest first. */
  readonly fonts: readonly FontMatchCandidate[];
  readonly allCaps: boolean;
  /** The reading again, along the line its letters stand on once they are known. */
  readonly style: WordStyleReading;
}

export interface LineFindResult {
  readonly found: boolean;
  readonly quad: Quad4 | null;
  /** True when chained glyphs touched the crop edge so a wider crop may capture more words. */
  readonly touchedEdge: boolean;
  readonly glyphCount: number;
  /** After a click: how much the line looks like words. About six letters on one line are worth 2. */
  readonly worth?: number;
}

export interface WordAnalysisResult {
  readonly stroke: StrokeExtractionResult;
  readonly style: WordStyleReading | null;
}
