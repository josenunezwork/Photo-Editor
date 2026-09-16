/**
 * The lab's deterministic software rasterizer (DT8).
 *
 * ## Why this module exists at all
 *
 * DT3's evaluators read pixels and nothing else. DT1's preparer produces those
 * pixels through `renderTextToPixels` (which needs `document.createElement`)
 * and `renderVectorToPixels` (which returns an all-zero buffer with no DOM, and
 * says nothing about it). An offline corpus that called the preparer would score
 * a black rectangle and report a contrast ratio for it.
 *
 * So the lab drives the *compiler* — `compileDesignCandidateV2`, which is pure
 * and is where every colour, font, size, frame and refusal actually lives — and
 * rasterizes the resulting `DesignMaterializationPlanV2` here.
 *
 * ## What that costs, stated once, because it bounds every printed number
 *
 * - **Refusals in the scorecard are DT1's.** Every compile refusal came out of
 *   the shipped compiler. This module's own refusals are counted separately and
 *   never merged into that number.
 * - **Line breaking is the shipped wrapper's.** `resolveTextEditingLayout` takes
 *   an injected measurer, so the lab supplies advances (`labTextMetrics.ts`) and
 *   the real wrapper does the wrapping, the auto-fit search and the `maxLines`
 *   clamp. Only glyph *advances* are modelled.
 * - **Glyph shapes are a coverage model, not outlines.** Ink is painted as
 *   per-character stems over a cap/x-height/descender band at a weight-derived
 *   stem ratio. Contrast is measured between real composited ink and real
 *   composited ground, at modelled glyph coverage.
 * - **Edges are aliased.** Shapes are point-sampled at pixel centres. An
 *   antialiased edge would change edge-density numbers by an amount nobody has
 *   measured, so the lab does the plain thing and says so.
 * - **The treatment layer is not rasterized.** A document-wide adjustment needs
 *   the GPU op graph. Candidates carrying one are counted and the count is
 *   printed beside the contrast numbers, so a reader can see how many results a
 *   treatment could have moved.
 * - **Only the four sRGB-space blend modes are implemented.** `multiply`,
 *   `darken`, `lighten` and `normal` are `blendSpace: 0` in
 *   `src/engine/blendModes.ts`, so their CPU form is exactly the shader's.
 *   `screen`, `overlay`, `soft-light` and `hard-light` are `blendSpace: 1` and
 *   would need the compositor's linear-space family mixing to be faithful;
 *   guessing at them would silently move every contrast number in the run. They
 *   are REFUSED, by name, and counted.
 * - **Paper is opaque white.** A `background: {kind:'none'}` spec has no ground,
 *   and a `DesignRenderSampleV1` must be an opaque composite.
 *   `LAB_PAPER_COLOR_V1` is a stated lab convention, not a value any spec
 *   authored.
 *
 * Pure: no capability, no I/O, no clock, no randomness, no network.
 */
import type { BlendMode } from '@/model/types';
import { normalizeTextRuns, type ResolvedRunStyle, type TextContent, type TextRun } from '@/model/Layer';
import { resolveTextEditingLayout, type TextEditingLine } from '@/lib/text/text';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';
import type { DesignRenderSampleV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import {
  type DesignMaterializationPlanV2,
  type DesignPlanColorV2,
  type DesignPlanShapeElementV2,
  type DesignPlanTextElementV2,
  type DesignPlanTextRunV2,
} from '@/lib/automation/studio/candidates/v2/compilerV2';
import { applyRoundedCornerAlphaV2, fitStudioRgba8V2 } from '@/lib/automation/studio/candidates/v2/imageFitV2';
import { designColorBytesV2 } from '@/lib/automation/studio/candidates/v2/shapeGeometryV2';
import {
  LAB_FONT_METRICS_V1, createLabTextMeasurerV1, labAdvancePxV1, labFontClassForStackV1,
  labFontClassIsInferredV1, labInkBandPxV1, labStemWidthPxV1,
} from './labTextMetrics';
import { dimensionText } from '@/lib/shell/copyFormat';

export const DESIGN_LAB_RASTER_V1 = 'design-lab-raster-v1' as const;

/**
 * The lab's paper. Opaque white, stated as a constant so no reader mistakes it
 * for something a specification chose.
 */
export const LAB_PAPER_COLOR_V1 = Object.freeze({ r: 255, g: 255, b: 255 });

/**
 * The lab renders small. A quality gate is only useful if it runs, and thirty-
 * odd candidates at print resolution would take minutes; the corpus is sized so
 * a 4x and an 8x downsample of a text frame still have pixels to say something
 * about, which is what `small-size-legibility` needs.
 */
export const LAB_MAX_CANVAS_PIXELS_V1 = 1_200_000;

export type LabRenderRefusalCodeV1 =
  | 'canvas-over-lab-limit'
  | 'unsupported-blend-mode'
  | 'missing-image-source'
  | 'image-fit-failed'
  | 'text-ink-not-painted';

export type LabBlendFnV1 = (backdrop: number, source: number) => number;

/**
 * The four `blendSpace: 0` modes, mapped to their separable sRGB form.
 *
 * A `Map` rather than a record so a mode the lab does not implement comes back
 * as `undefined` and becomes a refusal. A record with a fallback would render
 * `soft-light` as `normal` and report every number that followed as if the
 * composite were the app's.
 */
const SRGB_BLENDS: ReadonlyMap<BlendMode, LabBlendFnV1> = new Map<BlendMode, LabBlendFnV1>([
  ['normal', (_backdrop, source) => source],
  ['multiply', (backdrop, source) => (backdrop * source) / 255],
  ['darken', (backdrop, source) => Math.min(backdrop, source)],
  ['lighten', (backdrop, source) => Math.max(backdrop, source)],
]);

/** The modes a lab corpus may author, for a corpus test to assert against. */
export const LAB_SUPPORTED_BLEND_MODES_V1: readonly BlendMode[] = Object.freeze([...SRGB_BLENDS.keys()]);

const NORMAL_BLEND: LabBlendFnV1 = (_backdrop, source) => source;

export interface LabRenderNotesV1 {
  readonly imageElements: number;
  readonly shapeElements: number;
  readonly textElements: number;
  /**
   * Treatments carried by the plan and NOT rasterized. Printed beside the
   * contrast numbers so a reader can see how many results a document-wide
   * adjustment could have moved.
   */
  readonly treatmentElements: number;
  /** Total ink pixels the glyph model painted, before later elements covered any. */
  readonly textInkPixels: number;
  /**
   * Text runs whose font stack fell through to the lab's default metric class.
   * A brand kit may hold any family string at all; this counts how much of a
   * candidate is being measured against an assumed class rather than a modelled
   * one.
   */
  readonly inferredFontRuns: number;
  /** True when the plan declared no ground and the render sits on lab paper. */
  readonly onLabPaper: boolean;
}

export interface LabTextRenderV1 {
  readonly elementId: string;
  readonly requestedFontSizePx: number;
  readonly effectiveFontSizePx: number;
  readonly lineCount: number;
  readonly renderedLineCount: number;
  readonly clippedLineCount: number;
  readonly measuredWidthPx: number;
  readonly measuredHeightPx: number;
  readonly boxWidthPx: number;
  readonly boxHeightPx: number;
  readonly overflowXPx: number;
  readonly overflowYPx: number;
  readonly overflow: boolean;
  readonly inkPixels: number;
}

export type LabRenderResultV1 =
  | Readonly<{
    readonly code: 'rendered';
    readonly sample: DesignRenderSampleV1;
    readonly notes: LabRenderNotesV1;
    readonly textRenders: readonly LabTextRenderV1[];
  }>
  | Readonly<{ readonly code: LabRenderRefusalCodeV1; readonly elementId: string | null; readonly detail: string }>;

function refuse(code: LabRenderRefusalCodeV1, elementId: string | null, detail: string): LabRenderResultV1 {
  return Object.freeze({ code, elementId, detail });
}

interface Point { readonly x: number; readonly y: number }

/** A mutable opaque sRGB canvas. Alpha stays 255 for every pixel, always. */
interface LabCanvas {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
}

function createLabCanvas(width: number, height: number): LabCanvas {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < rgba.length; index += 4) {
    rgba[index] = LAB_PAPER_COLOR_V1.r;
    rgba[index + 1] = LAB_PAPER_COLOR_V1.g;
    rgba[index + 2] = LAB_PAPER_COLOR_V1.b;
    rgba[index + 3] = 255;
  }
  return { width, height, rgba };
}

/**
 * Composite one source colour onto one opaque backdrop pixel.
 *
 * The backdrop is opaque by construction (the canvas starts as opaque paper and
 * nothing here can lower an alpha), so the general Porter-Duff `source-over`
 * with a blend function collapses to `Cr = (1 − αs)·Cb + αs·B(Cb, Cs)`. Writing
 * the general form and then relying on `αb = 1` everywhere would be the same
 * arithmetic with more places to get it wrong.
 */
function blendPixel(
  canvas: LabCanvas,
  x: number,
  y: number,
  red: number,
  green: number,
  blue: number,
  alpha: number,
  blend: LabBlendFnV1,
): void {
  if (alpha <= 0 || x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
  const index = (y * canvas.width + x) * 4;
  const rgba = canvas.rgba;
  const inverse = 1 - alpha;
  rgba[index] = Math.round(inverse * rgba[index]! + alpha * blend(rgba[index]!, red));
  rgba[index + 1] = Math.round(inverse * rgba[index + 1]! + alpha * blend(rgba[index + 1]!, green));
  rgba[index + 2] = Math.round(inverse * rgba[index + 2]! + alpha * blend(rgba[index + 2]!, blue));
  // Alpha is deliberately untouched: the sample must stay an opaque composite.
}

/**
 * Even-odd scanline fill of a closed polygon, sampled at pixel centres.
 *
 * Scanline rather than per-pixel point-in-polygon because the difference is
 * `rows × edges` work against `pixels × edges`, and the corpus rasterizes an
 * ellipse as a 64-gon. The visit callback receives each covered pixel once.
 */
function fillPolygon(
  points: readonly Point[],
  clipX0: number,
  clipY0: number,
  clipX1: number,
  clipY1: number,
  visit: (x: number, y: number) => void,
): void {
  if (points.length < 3) return;
  let minimumY = Number.POSITIVE_INFINITY;
  let maximumY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    if (point.y < minimumY) minimumY = point.y;
    if (point.y > maximumY) maximumY = point.y;
  }
  const firstRow = Math.max(clipY0, Math.floor(minimumY));
  const lastRow = Math.min(clipY1 - 1, Math.ceil(maximumY));
  const crossings: number[] = [];
  for (let y = firstRow; y <= lastRow; y += 1) {
    const scan = y + 0.5;
    crossings.length = 0;
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index]!;
      const b = points[(index + 1) % points.length]!;
      if (a.y === b.y) continue;
      const low = Math.min(a.y, b.y);
      const high = Math.max(a.y, b.y);
      if (scan < low || scan >= high) continue;
      crossings.push(a.x + ((scan - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    if (crossings.length < 2) continue;
    crossings.sort((left, right) => left - right);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const from = Math.max(clipX0, Math.ceil(crossings[pair]! - 0.5));
      const to = Math.min(clipX1 - 1, Math.floor(crossings[pair + 1]! - 0.5));
      for (let x = from; x <= to; x += 1) visit(x, y);
    }
  }
}

/** Squared distance from a point to a segment; used for the stroke band. */
function distanceToSegment(px: number, py: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(px - a.x, py - a.y);
  let t = ((px - a.x) * dx + (py - a.y) * dy) / lengthSquared;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

/**
 * Stroke a polyline as a centre-aligned band of the stated width.
 *
 * Centre alignment is not a choice this module makes: `compileDesignCandidateV2`
 * already records `stroke-align → centre-aligned-stroke` as a substrate gap, so
 * an inside or outside stroke in a specification is already known to render as a
 * centred one. The lab paints what the plan says will be painted.
 *
 * A visited-mask keeps a pixel in two edges' bands from being composited twice,
 * which would darken every corner of a translucent stroke.
 */
function strokePolyline(
  points: readonly Point[],
  closed: boolean,
  widthPx: number,
  clipX0: number,
  clipY0: number,
  clipX1: number,
  clipY1: number,
  visited: Uint8Array,
  strideWidth: number,
  visit: (x: number, y: number) => void,
): void {
  if (points.length < 2 || widthPx <= 0) return;
  const half = widthPx / 2;
  const segments = closed ? points.length : points.length - 1;
  for (let index = 0; index < segments; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const x0 = Math.max(clipX0, Math.floor(Math.min(a.x, b.x) - half));
    const x1 = Math.min(clipX1 - 1, Math.ceil(Math.max(a.x, b.x) + half));
    const y0 = Math.max(clipY0, Math.floor(Math.min(a.y, b.y) - half));
    const y1 = Math.min(clipY1 - 1, Math.ceil(Math.max(a.y, b.y) + half));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const slot = (y - clipY0) * strideWidth + (x - clipX0);
        if (visited[slot] === 1) continue;
        if (distanceToSegment(x + 0.5, y + 0.5, a, b) > half) continue;
        visited[slot] = 1;
        visit(x, y);
      }
    }
  }
}

/** The plan's geometry as a point list in canvas space. Closed unless `line`. */
function shapeOutline(element: DesignPlanShapeElementV2): Readonly<{ points: readonly Point[]; closed: boolean }> {
  const { x, y, width, height } = element.frame;
  if (element.geometry === 'line') {
    return Object.freeze({ points: Object.freeze([{ x, y }, { x: x + width, y: y + height }]), closed: false });
  }
  if (element.geometry === 'ellipse') {
    const rx = width / 2;
    const ry = height / 2;
    const cx = x + rx;
    const cy = y + ry;
    const points: Point[] = [];
    // 64 segments: the largest lab canvas is under 1200 px on its long edge, so
    // the chord error of a 64-gon is well under half a pixel at any frame this
    // corpus can produce.
    for (let index = 0; index < 64; index += 1) {
      const angle = (index * 2 * Math.PI) / 64;
      points.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
    }
    return Object.freeze({ points: Object.freeze(points), closed: true });
  }
  if (element.geometry === 'polygon') {
    const rx = width / 2;
    const ry = height / 2;
    const cx = x + rx;
    const cy = y + ry;
    // Vertex 0 at the top, walking clockwise: `polygonPath` in
    // `src/model/VectorContent.ts`, so a lab polygon and a shipped one are the
    // same polygon rather than two rotations of it.
    const sides = Math.max(3, element.sides ?? 3);
    const points: Point[] = [];
    for (let index = 0; index < sides; index += 1) {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / sides;
      points.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
    }
    return Object.freeze({ points: Object.freeze(points), closed: true });
  }
  const radius = Math.max(0, Math.min(element.radiusPx, Math.min(width, height) / 2));
  if (radius <= 0) {
    return Object.freeze({
      points: Object.freeze([{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]),
      closed: true,
    });
  }
  const points: Point[] = [];
  const corners: readonly (readonly [number, number, number])[] = [
    [x + width - radius, y + radius, -Math.PI / 2],
    [x + width - radius, y + height - radius, 0],
    [x + radius, y + height - radius, Math.PI / 2],
    [x + radius, y + radius, Math.PI],
  ];
  for (const [cx, cy, start] of corners) {
    for (let step = 0; step <= 8; step += 1) {
      const angle = start + (step * Math.PI) / 16;
      points.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) });
    }
  }
  return Object.freeze({ points: Object.freeze(points), closed: true });
}

/**
 * One text element's `TextContent`, built the way `prepareV2` builds it.
 *
 * This duplicates `prepareV2.ts`'s private `textContentFor`. The duplication is
 * deliberate and bounded: the lab may consume `candidates/**` but not change it,
 * and the alternative — reaching into the preparer — would drag
 * `renderTextToPixels` and its `document` dependency back in, which is the whole
 * reason this module exists. The pinned parity test in `labRaster.test.ts` is
 * what keeps the copy honest: it asserts the run-splitting behaviour that the
 * shipped `sameRunStyleV2` produces.
 */
function sameRunStyle(left: DesignPlanTextRunV2, right: DesignPlanTextRunV2): boolean {
  return left.fontFamily === right.fontFamily && left.fontSizePx === right.fontSizePx
    && left.color === right.color && left.italic === right.italic
    && left.fontWeight === right.fontWeight && left.letterSpacingPx === right.letterSpacingPx;
}

function textContentFor(element: DesignPlanTextElementV2, y: number): TextContent {
  const first = element.runs[0]!;
  let content = '';
  const spans: TextRun[] = [];
  for (const run of element.runs) {
    const start = content.length;
    content += run.text;
    if (sameRunStyle(run, first)) continue;
    spans.push({
      start,
      end: content.length,
      style: {
        fontFamily: run.fontFamily,
        fontSize: run.fontSizePx,
        color: run.color,
        italic: run.italic,
        fontWeight: run.fontWeight,
        letterSpacing: run.letterSpacingPx,
      },
    });
  }
  const runs = normalizeTextRuns(content, spans);
  return {
    content,
    fontFamily: first.fontFamily,
    fontSize: first.fontSizePx,
    color: first.color,
    align: element.align,
    bold: false,
    italic: first.italic,
    fontWeight: first.fontWeight,
    fontStretch: 100,
    letterSpacing: first.letterSpacingPx,
    lineHeight: element.lineHeight,
    x: element.xPx,
    y,
    ...(element.boxWidthPx === null ? {} : { boxWidth: element.boxWidthPx }),
    ...(element.boxHeightPx === null ? {} : { boxHeight: element.boxHeightPx }),
    overflow: element.overflow,
    ...(runs ? { runs } : {}),
  };
}

/** `#rrggbb` or `#rrggbbaa` as bytes plus a 0..1 alpha. */
function parseCssColor(value: string): Readonly<{ r: number; g: number; b: number; a: number }> {
  const hex = value.startsWith('#') ? value.slice(1) : value;
  const read = (offset: number): number => Number.parseInt(hex.slice(offset, offset + 2), 16);
  const r = read(0);
  const g = read(2);
  const b = read(4);
  const a = hex.length >= 8 ? read(6) / 255 : 1;
  return Object.freeze({
    r: Number.isFinite(r) ? r : 0,
    g: Number.isFinite(g) ? g : 0,
    b: Number.isFinite(b) ? b : 0,
    a: Number.isFinite(a) ? a : 1,
  });
}

function planColor(color: DesignPlanColorV2): Readonly<{ r: number; g: number; b: number; a: number }> {
  const [r, g, b, alpha] = designColorBytesV2(color.hex, color.alphaBp);
  return Object.freeze({ r, g, b, a: alpha / 255 });
}

/**
 * Paint one text element's glyph coverage.
 *
 * The cursor arithmetic is the shipped painter's, on purpose: `renderTextToPixels`
 * places a line's left edge at `anchorX − (centre ? width/2 : right ? width : 0)`
 * and advances the cursor by each fragment's own width, so a lab painter that
 * stepped differently would drift out of the frame the layout says the type
 * occupies — and every contrast finding would then be measured over the wrong
 * pixels.
 */
function paintTextElement(
  canvas: LabCanvas,
  element: DesignPlanTextElementV2,
  lines: readonly TextEditingLine[],
  anchorX: number,
  anchorY: number,
  blend: LabBlendFnV1,
): number {
  const frame = element.frame;
  const clipX0 = Math.max(0, frame.x);
  const clipY0 = Math.max(0, frame.y);
  const clipX1 = Math.min(canvas.width, frame.x + frame.width);
  const clipY1 = Math.min(canvas.height, frame.y + frame.height);
  let inkPixels = 0;

  for (const line of lines) {
    const baseline = anchorY + line.baseline;
    let cursor = anchorX
      - (element.align === 'center' ? line.width / 2 : element.align === 'right' ? line.width : 0);
    for (const fragment of line.fragments) {
      const style: ResolvedRunStyle = fragment.style;
      const metric = LAB_FONT_METRICS_V1[labFontClassForStackV1(style.fontFamily)];
      const stem = labStemWidthPxV1(style.fontSize, style.fontWeight, metric);
      const paint = parseCssColor(style.color);
      const alpha = paint.a * element.opacity;
      // A fully transparent run paints nothing, so its pixels are not ink. The
      // count below feeds the `text-ink-not-painted` refusal, and counting a
      // pixel `blendPixel` declined to touch would make that guard report ink
      // for type that is not on the page — the exact fiction it exists to stop.
      // DT1 refuses an all-transparent text element upstream (`invisible-element`),
      // so this costs nothing today and keeps the guard true if that changes.
      const paints = alpha > 0;
      let pen = cursor;
      for (const character of fragment.text) {
        const advance = labAdvancePxV1(character, style);
        const band = labInkBandPxV1(character, style);
        if (band) {
          // The stem sits at the character's left edge and is at most its own
          // advance wide, so a narrow glyph in a condensed face cannot paint
          // ink where the next character's advance begins.
          const stemWidth = Math.max(1, Math.min(stem, Math.max(1, Math.round(advance))));
          const x0 = Math.max(clipX0, Math.round(frame.x + pen));
          const x1 = Math.min(clipX1, x0 + stemWidth);
          const y0 = Math.max(clipY0, Math.round(frame.y + baseline - band.abovePx));
          const y1 = Math.min(clipY1, Math.round(frame.y + baseline + band.belowPx));
          for (let y = y0; y < y1; y += 1) {
            for (let x = x0; x < x1; x += 1) {
              blendPixel(canvas, x, y, paint.r, paint.g, paint.b, alpha, blend);
              if (paints) inkPixels += 1;
            }
          }
        }
        pen += advance + style.letterSpacing;
      }
      cursor += fragment.width;
    }
  }
  return inkPixels;
}

/**
 * Rasterize a compiled plan into an opaque sRGB sample DT3 can read.
 *
 * Refusal, never repair, in both directions: a plan this module cannot render
 * faithfully comes back as a named refusal rather than as a partial picture, and
 * a text element whose glyph model painted nothing at all is refused rather than
 * handed to an evaluator that would happily split a gradient into two shades and
 * report a contrast ratio for type that is not there.
 */
export function rasterizeDesignPlanV1(input: Readonly<{
  readonly plan: DesignMaterializationPlanV2;
  readonly documentSource: StudioRgba8PixelsV1 | null;
  readonly referencePixels: ReadonlyMap<string, StudioRgba8PixelsV1>;
}>): LabRenderResultV1 {
  const plan = input.plan;
  const { canvasWidth: width, canvasHeight: height } = plan;
  if (width < 1 || height < 1 || width * height > LAB_MAX_CANVAS_PIXELS_V1) {
    return refuse('canvas-over-lab-limit', null, `${dimensionText(width, height, '')} exceeds the lab's ${LAB_MAX_CANVAS_PIXELS_V1}px budget`);
  }

  const canvas = createLabCanvas(width, height);
  const onLabPaper = plan.background.kind === 'none';
  if (plan.background.kind === 'color') {
    const ground = planColor(plan.background.color);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        blendPixel(canvas, x, y, ground.r, ground.g, ground.b, ground.a, NORMAL_BLEND);
      }
    }
  }

  let imageElements = 0;
  let shapeElements = 0;
  let textElements = 0;
  let treatmentElements = 0;
  let textInkPixels = 0;
  let inferredFontRuns = 0;
  const textRenders: LabTextRenderV1[] = [];
  const measurer = createLabTextMeasurerV1();

  for (const element of plan.elements) {
    if (element.kind === 'treatment') {
      treatmentElements += 1;
      continue;
    }
    // Only images and shapes carry a blend mode; a V2 text element composites
    // normally by construction, and asking a text element for `.blend` would
    // read `undefined` and refuse every candidate that contains type.
    let blend = NORMAL_BLEND;
    if (element.kind === 'image' || element.kind === 'shape') {
      const resolved = SRGB_BLENDS.get(element.blend);
      if (resolved === undefined) {
        return refuse('unsupported-blend-mode', element.id,
          `${element.blend} needs the compositor's linear-space mixing; the lab implements only the sRGB-space four`);
      }
      blend = resolved;
    }

    if (element.kind === 'image') {
      const source = element.ref.source === 'document'
        ? input.documentSource
        : input.referencePixels.get(element.ref.digest) ?? null;
      if (!source) {
        return refuse('missing-image-source', element.id, `no pixels for ${element.ref.source} image`);
      }
      const fitted = fitStudioRgba8V2(
        source, element.frame.width, element.frame.height,
        { fit: element.fit, focal: element.focal }, LAB_MAX_CANVAS_PIXELS_V1 * 4,
      );
      if (!fitted) return refuse('image-fit-failed', element.id, 'the shipped fitter refused this frame');
      applyRoundedCornerAlphaV2(fitted, element.frame.width, element.frame.height, element.radiusPx);
      for (let row = 0; row < element.frame.height; row += 1) {
        for (let column = 0; column < element.frame.width; column += 1) {
          const offset = (row * element.frame.width + column) * 4;
          const alpha = (fitted[offset + 3]! / 255) * element.opacity;
          blendPixel(canvas, element.frame.x + column, element.frame.y + row,
            fitted[offset]!, fitted[offset + 1]!, fitted[offset + 2]!, alpha, blend);
        }
      }
      imageElements += 1;
      continue;
    }

    if (element.kind === 'shape') {
      shapeElements += 1;
      const outline = shapeOutline(element);
      const clipX0 = Math.max(0, element.frame.x - Math.ceil((element.stroke?.widthPx ?? 0) / 2) - 1);
      const clipY0 = Math.max(0, element.frame.y - Math.ceil((element.stroke?.widthPx ?? 0) / 2) - 1);
      const clipX1 = Math.min(width, element.frame.x + element.frame.width + Math.ceil((element.stroke?.widthPx ?? 0) / 2) + 1);
      const clipY1 = Math.min(height, element.frame.y + element.frame.height + Math.ceil((element.stroke?.widthPx ?? 0) / 2) + 1);
      if (outline.closed) {
        const fill = element.fill.kind === 'solid' ? element.fill.color : element.fill.rendered;
        const paint = planColor(fill);
        const alpha = paint.a * element.opacity;
        if (alpha > 0) {
          fillPolygon(outline.points, clipX0, clipY0, clipX1, clipY1, (x, y) => {
            blendPixel(canvas, x, y, paint.r, paint.g, paint.b, alpha, blend);
          });
        }
      }
      if (element.stroke && element.stroke.widthPx > 0) {
        const paint = planColor(element.stroke.color);
        const alpha = paint.a * element.opacity;
        if (alpha > 0) {
          const strideWidth = Math.max(1, clipX1 - clipX0);
          const visited = new Uint8Array(strideWidth * Math.max(1, clipY1 - clipY0));
          strokePolyline(outline.points, outline.closed, element.stroke.widthPx,
            clipX0, clipY0, clipX1, clipY1, visited, strideWidth, (x, y) => {
              blendPixel(canvas, x, y, paint.r, paint.g, paint.b, alpha, blend);
            });
        }
      }
      continue;
    }

    textElements += 1;
    for (const run of element.runs) if (labFontClassIsInferredV1(run.fontFamily)) inferredFontRuns += 1;
    const probe = textContentFor(element, 0);
    const layout = resolveTextEditingLayout(probe, measurer.measure, measurer.applyStyle);
    const lines = layout.editingLines;
    const renderedLineCount = Math.max(0, Math.min(lines.length, layout.maxLines));
    const painted = lines.slice(0, renderedLineCount);
    const lastLine = lines[lines.length - 1];
    const lastPainted = painted[painted.length - 1];
    const measuredHeightPx = lastLine ? lastLine.top + lastLine.height : 0;
    const paintedHeightPx = lastPainted ? lastPainted.top + lastPainted.height : 0;
    let measuredWidthPx = 0;
    for (const line of lines) measuredWidthPx = Math.max(measuredWidthPx, line.width);
    const slack = element.frame.height - paintedHeightPx;
    const valignOffsetPx = element.valign === 'top' || slack <= 0
      ? 0
      : Math.round(element.valign === 'middle' ? slack / 2 : slack);
    const anchorX = element.boxWidthPx !== null
      ? element.xPx + (element.align === 'center' ? element.boxWidthPx / 2 : element.align === 'right' ? element.boxWidthPx : 0)
      : element.xPx;
    const inkPixels = paintTextElement(canvas, element, painted, anchorX, valignOffsetPx, blend);
    // A text element that painted no ink is a broken render, not a clean one.
    // Without this, a glyph painter that stopped working would leave Otsu
    // splitting two shades of a background gradient and reporting a confident
    // contrast ratio for text nobody can see.
    if (inkPixels === 0) {
      return refuse('text-ink-not-painted', element.id,
        `${renderedLineCount} painted line(s) produced no ink pixels`);
    }
    textInkPixels += inkPixels;
    const layoutBoxWidthPx = element.boxWidthPx ?? element.frame.width;
    const layoutBoxHeightPx = element.boxHeightPx ?? element.frame.height;
    const overflowXPx = Math.max(0, Math.round(measuredWidthPx - layoutBoxWidthPx));
    const overflowYPx = Math.max(0, Math.round(measuredHeightPx - layoutBoxHeightPx));
    textRenders.push(Object.freeze({
      elementId: element.id,
      requestedFontSizePx: element.fontSizePx,
      effectiveFontSizePx: layout.effectiveFontSize,
      lineCount: lines.length,
      renderedLineCount,
      clippedLineCount: Math.max(0, lines.length - renderedLineCount),
      measuredWidthPx: Math.round(measuredWidthPx),
      measuredHeightPx: Math.round(measuredHeightPx),
      boxWidthPx: layoutBoxWidthPx,
      boxHeightPx: layoutBoxHeightPx,
      overflowXPx,
      overflowYPx,
      overflow: overflowXPx > 0 || overflowYPx > 0 || lines.length > renderedLineCount,
      inkPixels,
    }));
  }

  return Object.freeze({
    code: 'rendered' as const,
    sample: Object.freeze({ width, height, rgba: canvas.rgba }),
    notes: Object.freeze({
      imageElements, shapeElements, textElements, treatmentElements,
      textInkPixels, inferredFontRuns, onLabPaper,
    }),
    textRenders: Object.freeze(textRenders),
  });
}
