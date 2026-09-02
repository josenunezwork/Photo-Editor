/**
 * Spec-side geometry and reference resolution shared by the DT3 evaluators.
 *
 * The layout evaluators all need the same three things — the elements that own
 * a frame, the type size a text element actually renders at, and the literal
 * colour a palette token resolves to — and each of those has exactly one
 * defensible answer. Deriving them once here is what stops `hierarchy` and
 * `contrast` from disagreeing about how big a headline is.
 */
import {
  DESIGN_LAYOUT_UNITS_V2, DESIGN_SYSTEM_COLORS_V2,
  type DesignCandidateSpecV2, type DesignElementV2, type DesignFrameV2,
  type DesignImageElementV2, type DesignPaletteTokenIdV2, type DesignTextElementV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import type { BrandKitFactsV1 } from './evaluatorPort';
import { parseDesignHexColorV1, type DesignSrgb8V1 } from './designColorMetrics';

/** An element that occupies space. `treatment` is document-wide and has no frame. */
export interface DesignPlacedElementV1 {
  readonly id: string;
  readonly kind: 'image' | 'shape' | 'text';
  readonly frame: DesignFrameV2;
}

export function designPlacedElementsV1(spec: DesignCandidateSpecV2): readonly DesignPlacedElementV1[] {
  const placed: DesignPlacedElementV1[] = [];
  for (const element of spec.elements) {
    if (element.kind === 'treatment') continue;
    placed.push(Object.freeze({ id: element.id, kind: element.kind, frame: element.frame }));
  }
  return Object.freeze(placed);
}

export function designTextElementsV1(spec: DesignCandidateSpecV2): readonly DesignTextElementV2[] {
  const texts: DesignTextElementV2[] = [];
  for (const element of spec.elements) if (element.kind === 'text') texts.push(element);
  return Object.freeze(texts);
}

export function designImageElementsV1(spec: DesignCandidateSpecV2): readonly DesignImageElementV2[] {
  const images: DesignImageElementV2[] = [];
  for (const element of spec.elements) if (element.kind === 'image') images.push(element);
  return Object.freeze(images);
}

export interface DesignTextSizeV1 {
  /**
   * Rendered size in canvas pixels. `sizePm` is permille of the canvas MIN edge
   * (`DESIGN_TYPE_SIZE_REFERENCE_V2`), and the size is resolved against the
   * *canvas* rather than against the render sample, because the sample may be a
   * small preview while WCAG's large-text thresholds are stated in the pixels
   * the reader will actually see.
   */
  readonly sizePx: number;
  readonly sizePm: number;
  /** The step weight plus the run's delta; a run may be bolder than its step. */
  readonly weight: number;
}

/**
 * The dominant type size of a text element: the largest step any of its runs
 * uses. A mixed-size paragraph is judged by its biggest type, which is what a
 * reader's eye lands on and what the hierarchy ladder is really about.
 *
 * Returns null when no run resolves to a declared step. The V2 parser already
 * closes that hole, so a null here means the caller handed over an unparsed
 * object; the evaluator declines to measure rather than assuming a size.
 */
export function designTextSizeV1(
  spec: DesignCandidateSpecV2,
  element: DesignTextElementV2,
): DesignTextSizeV1 | null {
  const minEdge = Math.min(spec.canvas.width, spec.canvas.height);
  let bestSizePm = -1;
  let bestWeight = 400;
  for (const run of element.runs) {
    const step = spec.typeScale.steps.find((candidate) => candidate.id === run.step);
    if (!step) continue;
    if (step.sizePm > bestSizePm) {
      bestSizePm = step.sizePm;
      bestWeight = step.weight + run.weightDelta;
    }
  }
  if (bestSizePm < 0) return null;
  return Object.freeze({
    sizePm: bestSizePm,
    sizePx: (bestSizePm / DESIGN_LAYOUT_UNITS_V2) * minEdge,
    weight: bestWeight,
  });
}

/**
 * WCAG 2.2 SC 1.4.3 "large scale" text: at least 18 point, or 14 point bold. The
 * CSS-pixel equivalents the WCAG understanding documents give are 24px and
 * 18.66px, and those are what a raster canvas can actually be measured against.
 */
export const DESIGN_LARGE_TEXT_PX_V1 = 24;
export const DESIGN_LARGE_BOLD_TEXT_PX_V1 = 18.66;
export const DESIGN_BOLD_WEIGHT_V1 = 700;

export function designTextIsLargeScaleV1(size: DesignTextSizeV1): boolean {
  return size.sizePx >= DESIGN_LARGE_TEXT_PX_V1
    || (size.weight >= DESIGN_BOLD_WEIGHT_V1 && size.sizePx >= DESIGN_LARGE_BOLD_TEXT_PX_V1);
}

/**
 * Resolve a palette token to a literal colour, or null when this port cannot.
 *
 * Three sources, three answers:
 * - `system` always resolves; the table is shipped and frozen.
 * - `brand` resolves only when a kit is supplied and the slot exists. A spec
 *   naming slot 5 against a three-colour kit is a cross-artifact mismatch, not
 *   malformed data, so it resolves to null (not measured) rather than throwing —
 *   a kit edit is a legitimate way to get there and it must not crash a review.
 * - `reference` never resolves here: the evaluator port carries a spec, a render
 *   and a kit, and deliberately not the reference board. Recorded as a follow-up
 *   on the DT3 record rather than papered over with a guess.
 *
 * A kit colour that is not `#rrggbb` DOES throw. That is malformed data from a
 * local asset we own, and a silently substituted colour would make a brand
 * conformance number that is worse than no number at all.
 */
export function resolveDesignTokenColorV1(
  spec: DesignCandidateSpecV2,
  tokenId: DesignPaletteTokenIdV2,
  kit: BrandKitFactsV1 | null,
): DesignSrgb8V1 | null {
  const token = spec.palette.tokens.find((candidate) => candidate.id === tokenId);
  if (!token) return null;
  if (token.from.source === 'system') return parseDesignHexColorV1(DESIGN_SYSTEM_COLORS_V2[token.from.id]);
  if (token.from.source === 'brand') {
    const value = kit?.colors[token.from.index];
    return typeof value === 'string' ? parseDesignHexColorV1(value) : null;
  }
  return null;
}

/** Every palette token an element paints with, in a stable order. */
export function designElementTokensV1(element: DesignElementV2): readonly DesignPaletteTokenIdV2[] {
  const tokens: DesignPaletteTokenIdV2[] = [];
  const add = (token: DesignPaletteTokenIdV2) => { if (!tokens.includes(token)) tokens.push(token); };
  if (element.kind === 'shape') {
    if (element.fill.kind === 'solid') add(element.fill.token);
    else { add(element.fill.fromToken); add(element.fill.toToken); }
    if (element.stroke) add(element.stroke.token);
  } else if (element.kind === 'text') {
    for (const run of element.runs) add(run.token);
  }
  return Object.freeze(tokens);
}

/** Permille intersection of two frames, or null when they do not overlap. */
export function designFrameIntersectionV1(a: DesignFrameV2, b: DesignFrameV2): DesignFrameV2 | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return Object.freeze({ x, y, width: right - x, height: bottom - y });
}

/**
 * Exact union area of axis-aligned permille rectangles, in permille squared.
 *
 * The coverage grid these evaluators use elsewhere quantises to 1% cells, which
 * is fine for "roughly how much of the canvas" questions and wrong for "is
 * there any overlap at all": a text frame sitting on a narrow image produces a
 * real intersection that rounds to zero cells, and a zero there reads as "no
 * conflict" when the truth is "we could not see it". Frames are integers, so
 * the exact answer is available for the asking — coordinate-compress the edges
 * and sum the covered sub-rectangles. Rect counts here are bounded by the
 * spec's 32-element cap, so the quadratic sweep is trivially small.
 */
export function designExactUnionAreaV1(rects: readonly DesignFrameV2[]): number {
  if (rects.length === 0) return 0;
  const xs = [...new Set(rects.flatMap((rect) => [rect.x, rect.x + rect.width]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap((rect) => [rect.y, rect.y + rect.height]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i + 1 < xs.length; i += 1) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    for (let j = 0; j + 1 < ys.length; j += 1) {
      const y0 = ys[j]!;
      const y1 = ys[j + 1]!;
      const covered = rects.some((rect) => rect.x <= x0 && x1 <= rect.x + rect.width
        && rect.y <= y0 && y1 <= rect.y + rect.height);
      if (covered) area += (x1 - x0) * (y1 - y0);
    }
  }
  return area;
}
