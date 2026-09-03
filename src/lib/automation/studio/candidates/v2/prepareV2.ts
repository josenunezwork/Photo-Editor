/**
 * Design Spec V2 preparation (DT1): a materialization plan becomes real editor
 * layers.
 *
 * V1's preparer builds four layers — image, optional rectangle, headline, body —
 * each sized to its own frame, with no background at all, which is why every V1
 * preset has to carry a full-bleed photograph or publish a partly transparent
 * document. This one builds the authored stack: a ground, any number of images
 * with either fit and a focal point, shapes with corner radii, gradients and
 * strokes, text with per-run styling from a real type scale, a document-wide
 * treatment, and a grid that arrives as guide metadata.
 *
 * What it does **not** do is acquire anything. It returns layers, pixels and
 * measurements. It opens no document, holds no capability, writes no storage,
 * calls no provider and touches no network; binding a prepared V2 candidate to
 * the one-use activation path is a separate, later decision with its own review.
 *
 * The measured render summary per text element is a deliverable in its own
 * right, not a debugging aid: DT3's typography and copy-fit evaluators cannot
 * exist without measured line boxes, and a renderer that silently auto-fits
 * every overflow destroys the very signal they are meant to report.
 */
import { instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { fragmentFontShorthand, renderTextToPixels, resolveTextEditingLayout, type TextStyleApplier } from '@/lib/text/text';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { createDocument, type Document } from '@/model/Document';
import type { LayoutFrame } from '@/model/LayoutFrame';
import { createAdjustmentLayer, createId, createRasterLayer, normalizeTextRuns, type Layer, type TextContent, type TextRun } from '@/model/Layer';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';
import { frozenStudioLookV1 } from '@/lib/automation/studio/materializationMapping';
import { STUDIO_PREPARATION_LIMITS_V1 } from '@/lib/automation/studio/preparationLimits';
import type { DesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import type { DesignTextWrapV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  DESIGN_CANDIDATE_COMPILER_V2,
  type DesignMaterializationPlanV2,
  type DesignPlanShapeElementV2,
  type DesignPlanTextElementV2,
  type DesignPlanTextRunV2,
} from './compilerV2';
import { applyRoundedCornerAlphaV2, fitStudioRgba8V2 } from './imageFitV2';
import { designColorBytesV2, designShapeVectorContentV2 } from './shapeGeometryV2';

export const DESIGN_CANDIDATE_PREPARER_V2 = 'design-candidate-preparer-v2' as const;

/**
 * The measured result of rendering one text element.
 *
 * Every field is a number in device pixels, so nothing here needs a legend to be
 * read, and "it overflowed" is a quantity rather than an adjective. `lineCount`
 * counts what the wrapper produced; `renderedLineCount` counts what was actually
 * painted; the difference is copy the composition dropped, which is exactly the
 * fact a copy-fit evaluator has to report and a designer has to see.
 */
export interface DesignTextRenderV2 {
  readonly elementId: string;
  readonly wrap: DesignTextWrapV2;
  /** The type scale's own size before auto-fit had a say. */
  readonly requestedFontSizePx: number;
  /** The size actually painted; equal to the requested size unless auto-fit shrank it. */
  readonly effectiveFontSizePx: number;
  readonly lineHeightPx: number;
  readonly lineCount: number;
  readonly renderedLineCount: number;
  readonly clippedLineCount: number;
  /** Widest line advance over ALL wrapped lines, including clipped ones. */
  readonly measuredWidthPx: number;
  /** Full stack height over ALL wrapped lines, including clipped ones. */
  readonly measuredHeightPx: number;
  /** Stack height of the lines actually painted; what `valignOffsetPx` centres. */
  readonly paintedHeightPx: number;
  readonly boxWidthPx: number;
  readonly boxHeightPx: number;
  readonly overflowXPx: number;
  readonly overflowYPx: number;
  readonly overflow: boolean;
  readonly valignOffsetPx: number;
}

export interface PreparedDesignLayerV2 {
  readonly layer: Layer;
  /** `null` for a layer that carries no raster of its own — the treatment. */
  readonly pixels: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  /** The spec element this layer came from; `null` for the background. */
  readonly elementId: string | null;
}

export interface PreparedDesignCandidateV2 {
  readonly document: Document;
  /** Bottom to top, background first — the same order `document.layers` holds. */
  readonly layers: readonly PreparedDesignLayerV2[];
  readonly textRenders: readonly DesignTextRenderV2[];
  readonly preparedBytes: number;
  readonly plan: DesignMaterializationPlanV2;
}

export type DesignPrepareRefusalCodeV2 =
  | 'invalid-plan'
  | 'text-measurement-unavailable'
  | 'missing-document-image'
  | 'missing-reference-image'
  | 'image-fit-failed'
  | 'empty-render'
  | 'over-byte-budget';

export type PrepareDesignCandidateResultV2 =
  | Readonly<{ readonly code: 'prepared'; readonly prepared: PreparedDesignCandidateV2 }>
  | Readonly<{ readonly code: DesignPrepareRefusalCodeV2; readonly elementId: string | null }>;

/**
 * How text is measured. Injectable because measurement is the one part of this
 * module that needs a live font stack: a real browser supplies a canvas context,
 * and a caller that has none must say so rather than receive fabricated metrics
 * that would flow straight into DT3's typography findings.
 */
export interface DesignTextMeasurerV2 {
  readonly measure: Pick<CanvasRenderingContext2D, 'measureText'>;
  readonly applyStyle: TextStyleApplier;
}

function refuse(code: DesignPrepareRefusalCodeV2, elementId: string | null = null): PrepareDesignCandidateResultV2 {
  return Object.freeze({ code, elementId });
}

/**
 * A measurer over a real 2D context, configured exactly as `renderTextToPixels`
 * configures its own: alphabetic baseline (ascent metrics are baseline-relative,
 * so a measurer left on `'top'` reports ~0 and collapses every mixed line) and
 * one font assignment per distinct style.
 */
export function createCanvasTextMeasurerV2(): DesignTextMeasurerV2 | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.textBaseline = 'alphabetic';
  let lastFont = '';
  const applyStyle: TextStyleApplier = (style) => {
    const font = fragmentFontShorthand(style);
    if (font === lastFont) return;
    lastFont = font;
    context.font = font;
  };
  return Object.freeze({ measure: context, applyStyle });
}

function visibleAlpha(pixels: Uint8Array): boolean {
  for (let index = 3; index < pixels.byteLength; index += 4) if (pixels[index] !== 0) return true;
  return false;
}

/**
 * Structural guard over the plan.
 *
 * Deliberately lighter than V1's descriptor-safe rebuild: V1's plan crosses into
 * a capability-bearing materializer and must therefore be re-derived from parser
 * output, while a V2 plan crosses nothing yet. When it does, that verification is
 * the wiring lane's to add — and this comment is where it starts.
 */
function usablePlan(plan: DesignMaterializationPlanV2): boolean {
  return plan !== null && typeof plan === 'object'
    && plan.version === DESIGN_CANDIDATE_COMPILER_V2
    && plan.kind === 'design-materialization-plan-v2'
    && Number.isSafeInteger(plan.canvasWidth) && Number.isSafeInteger(plan.canvasHeight)
    && plan.canvasWidth >= 1 && plan.canvasHeight >= 1
    && plan.canvasWidth <= STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge
    && plan.canvasHeight <= STUDIO_PREPARATION_LIMITS_V1.maxCanvasEdge
    && plan.canvasWidth * plan.canvasHeight <= STUDIO_PREPARATION_LIMITS_V1.maxCanvasPixels
    && Array.isArray(plan.elements);
}

/** Solid RGBA fill; the ground V1 never had. */
function backgroundPixels(width: number, height: number, hex: string, alphaBp: number): Uint8Array {
  const [red, green, blue, alpha] = designColorBytesV2(hex, alphaBp);
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = red;
    pixels[index + 1] = green;
    pixels[index + 2] = blue;
    pixels[index + 3] = alpha;
  }
  return pixels;
}

/**
 * Build one text element's `TextContent`.
 *
 * The layer default is the FIRST run's style and the remaining runs become ADR
 * 0039 runs over the concatenated content. A single-run element therefore
 * carries no `runs` key at all — byte-for-byte an ordinary text layer — which is
 * what keeps a V2 headline editable with the same tools, the same inline editor
 * and the same project format as a hand-typed one.
 */
function sameRunStyleV2(left: DesignPlanTextRunV2, right: DesignPlanTextRunV2): boolean {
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
    // A run that resolves to the layer default states no override, and ADR
    // 0039's gaps already mean exactly that. Emitting one anyway would leave a
    // redundant span on every uniform layer — `normalizeTextRuns` keeps a
    // fully-specified style even when it happens to equal the default, since it
    // cannot know the default was where the values came from.
    if (sameRunStyleV2(run, first)) continue;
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
  // Normalization still runs: it snaps boundaries to grapheme edges, merges
  // equal neighbours, and returns `undefined` when nothing survives — which is
  // what keeps a single-style element byte-for-byte an ordinary text layer.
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

/**
 * Measure, place vertically, then paint.
 *
 * Vertical alignment is a two-pass affair because the substrate has no valign:
 * the stack has to be measured before it can be centred. `y` is the only field
 * the second pass changes, and `y` reaches nothing but the anchor — the wrap,
 * the auto-fit search and the line count all depend on the box, not the origin —
 * so the measured layout and the painted layout are the same layout.
 *
 * The offset is never negative, so a stack taller than its frame stays top-
 * aligned and its overflow stays measurable instead of being pushed off the top.
 */
function prepareText(
  element: DesignPlanTextElementV2,
  measurer: DesignTextMeasurerV2,
): Readonly<{ pixels: Uint8Array; content: TextContent; render: DesignTextRenderV2 }> {
  const probe = textContentFor(element, 0);
  const layout = resolveTextEditingLayout(probe, measurer.measure, measurer.applyStyle);
  const lines = layout.editingLines;
  const renderedLineCount = Math.max(0, Math.min(lines.length, layout.maxLines));
  const lastLine = lines[lines.length - 1];
  const lastPainted = lines[renderedLineCount - 1];
  const measuredHeightPx = lastLine ? lastLine.top + lastLine.height : 0;
  const paintedHeightPx = lastPainted ? lastPainted.top + lastPainted.height : 0;
  let measuredWidthPx = 0;
  for (const line of lines) measuredWidthPx = Math.max(measuredWidthPx, line.width);

  const slack = element.frame.height - paintedHeightPx;
  const valignOffsetPx = element.valign === 'top' || slack <= 0
    ? 0
    : Math.round(element.valign === 'middle' ? slack / 2 : slack);

  const content = textContentFor(element, valignOffsetPx);
  const pixels = renderTextToPixels(content, element.frame.width, element.frame.height);
  // Overflow is measured against the box the text was actually laid out and
  // clipped to, NOT the authored frame. For a `maxLines` element the two
  // differ: the box is N line boxes tall inside a taller frame, so measuring
  // against the frame reports overflowYPx = 0 while lines are being dropped —
  // a number that says "it fits" about text that visibly does not. The whole
  // point of this record is that DT3's copy-fit evaluator can trust it.
  const layoutBoxWidthPx = element.boxWidthPx ?? element.frame.width;
  const layoutBoxHeightPx = element.boxHeightPx ?? element.frame.height;
  const overflowXPx = Math.max(0, measuredWidthPx - layoutBoxWidthPx);
  const overflowYPx = Math.max(0, measuredHeightPx - layoutBoxHeightPx);
  return Object.freeze({
    pixels,
    content,
    render: Object.freeze({
      elementId: element.id,
      wrap: element.wrap,
      requestedFontSizePx: element.fontSizePx,
      effectiveFontSizePx: layout.effectiveFontSize,
      lineHeightPx: layout.lineHeight,
      lineCount: lines.length,
      renderedLineCount,
      clippedLineCount: Math.max(0, lines.length - renderedLineCount),
      measuredWidthPx,
      measuredHeightPx,
      paintedHeightPx,
      boxWidthPx: layoutBoxWidthPx,
      boxHeightPx: layoutBoxHeightPx,
      overflowXPx,
      overflowYPx,
      overflow: overflowXPx > 0 || overflowYPx > 0 || lines.length > renderedLineCount,
      valignOffsetPx,
    }),
  });
}

function prepareShape(element: DesignPlanShapeElementV2): Readonly<{ pixels: Uint8Array; vector: ReturnType<typeof designShapeVectorContentV2> }> {
  const paint = element.fill.kind === 'solid' ? element.fill.color : element.fill.rendered;
  const vector = designShapeVectorContentV2({
    id: element.id,
    geometry: element.geometry,
    sides: element.sides,
    width: element.frame.width,
    height: element.frame.height,
    radiusPx: element.radiusPx,
    fill: { color: paint.hex, alpha: paint.alphaBp / 10_000 },
    stroke: element.stroke
      ? { color: element.stroke.color.hex, alpha: element.stroke.color.alphaBp / 10_000, widthPx: element.stroke.widthPx }
      : null,
  });
  return Object.freeze({ pixels: new Uint8Array(renderVectorToPixels(vector, element.frame.width, element.frame.height)), vector });
}

/**
 * The grid as guide metadata.
 *
 * `LayoutFrame` already carries columns, a gutter and margins and paints
 * nothing, so a V2 grid does not need a new document concept — it needs the one
 * that already exists. The compiler has already refused any grid whose pixel
 * margins or gutter `normalizeLayoutFrames` would renormalize, so nothing here
 * can arrive at a document with a grid the designer did not draw.
 */
function gridLayoutFrame(plan: DesignMaterializationPlanV2, documentId: string): LayoutFrame[] {
  if (!plan.grid) return [];
  return [{
    id: `${documentId}-grid`,
    name: 'Design grid',
    x: 0,
    y: 0,
    width: plan.canvasWidth,
    height: plan.canvasHeight,
    columns: plan.grid.columns,
    gutter: plan.grid.gutterPx,
    margin: { top: plan.grid.marginYPx, right: plan.grid.marginXPx, bottom: plan.grid.marginYPx, left: plan.grid.marginXPx },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    visible: true,
  }];
}

/**
 * Build the layers a V2 plan describes, bottom to top.
 *
 * Layer names are the authored element ids on purpose: findings, critique
 * requests and the layers panel then all address the same composition by the
 * same name, which is the whole Set-of-Marks argument applied to the thing the
 * person is actually looking at.
 */
export function prepareDesignCandidateV2(input: Readonly<{
  readonly plan: DesignMaterializationPlanV2;
  readonly context: DesignResolutionContextV2;
  readonly documentSource: StudioRgba8PixelsV1 | null;
  readonly textMeasurer?: DesignTextMeasurerV2 | null;
}>): PrepareDesignCandidateResultV2 {
  const plan = input.plan;
  if (!usablePlan(plan)) return refuse('invalid-plan');
  const documentId = createId('studio-document');
  const limits = STUDIO_PREPARATION_LIMITS_V1;
  const layers: PreparedDesignLayerV2[] = [];
  const textRenders: DesignTextRenderV2[] = [];
  let preparedBytes = 0;

  const account = (pixels: Uint8Array): boolean => {
    preparedBytes += pixels.byteLength;
    return Number.isSafeInteger(preparedBytes) && preparedBytes <= limits.maxPreparedBytes;
  };

  if (plan.background.kind === 'color') {
    const pixels = backgroundPixels(plan.canvasWidth, plan.canvasHeight, plan.background.color.hex, plan.background.color.alphaBp);
    if (!account(pixels)) return refuse('over-byte-budget');
    const layer = createRasterLayer({ id: `${documentId}-background`, name: 'Background', width: plan.canvasWidth, height: plan.canvasHeight });
    layers.push(Object.freeze({ layer, pixels, width: plan.canvasWidth, height: plan.canvasHeight, elementId: null }));
  }

  let measurer = input.textMeasurer ?? null;
  for (const element of plan.elements) {
    if (element.kind === 'treatment') {
      const preset = frozenStudioLookV1(element.look);
      const id = `${documentId}-el-${element.id}`;
      const layer = createAdjustmentLayer({
        id,
        name: `Treatment: ${element.look}`,
        width: plan.canvasWidth,
        height: plan.canvasHeight,
        effects: instantiateOpPresetNodes(preset, opPresetInstanceKey(documentId, 1, id, preset.id)),
        opacity: element.opacity,
      });
      // A treatment is document-wide and the grammar pins it to the top of the
      // stack, so it is a backdrop adjustment layer rather than V1's effect
      // chain on the image layer. It allocates no raster, which is why
      // `pixels` is nullable here at all.
      layers.push(Object.freeze({ layer, pixels: null, width: plan.canvasWidth, height: plan.canvasHeight, elementId: element.id }));
      continue;
    }

    const frame = element.frame;
    const layerId = `${documentId}-el-${element.id}`;

    if (element.kind === 'image') {
      const source = element.ref.source === 'document'
        ? input.documentSource
        : input.context.referencePixels.get(element.ref.digest) ?? null;
      if (!source) return refuse(element.ref.source === 'document' ? 'missing-document-image' : 'missing-reference-image', element.id);
      const pixels = fitStudioRgba8V2(source, frame.width, frame.height, { fit: element.fit, focal: element.focal }, limits.maxPreparedBytes);
      if (!pixels) return refuse('image-fit-failed', element.id);
      applyRoundedCornerAlphaV2(pixels, frame.width, frame.height, element.radiusPx);
      if (!visibleAlpha(pixels)) return refuse('empty-render', element.id);
      if (!account(pixels)) return refuse('over-byte-budget', element.id);
      const layer = createRasterLayer({
        id: layerId, name: element.id, width: frame.width, height: frame.height,
        offset: { x: frame.x, y: frame.y }, opacity: element.opacity, blendMode: element.blend,
      });
      layers.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height, elementId: element.id }));
      continue;
    }

    if (element.kind === 'shape') {
      const { pixels, vector } = prepareShape(element);
      if (!visibleAlpha(pixels)) return refuse('empty-render', element.id);
      if (!account(pixels)) return refuse('over-byte-budget', element.id);
      const layer = createRasterLayer({
        id: layerId, name: element.id, width: frame.width, height: frame.height,
        offset: { x: frame.x, y: frame.y }, opacity: element.opacity, blendMode: element.blend,
      });
      layer.vector = vector;
      layers.push(Object.freeze({ layer, pixels, width: frame.width, height: frame.height, elementId: element.id }));
      continue;
    }

    measurer = measurer ?? createCanvasTextMeasurerV2();
    if (!measurer) return refuse('text-measurement-unavailable', element.id);
    const text = prepareText(element, measurer);
    if (!visibleAlpha(text.pixels)) return refuse('empty-render', element.id);
    if (!account(text.pixels)) return refuse('over-byte-budget', element.id);
    const layer = createRasterLayer({
      id: layerId, name: element.id, width: frame.width, height: frame.height,
      offset: { x: frame.x, y: frame.y }, opacity: element.opacity,
    });
    layer.text = text.content;
    layers.push(Object.freeze({ layer, pixels: text.pixels, width: frame.width, height: frame.height, elementId: element.id }));
    textRenders.push(text.render);
  }

  if (layers.length === 0) return refuse('empty-render');
  const documentValue = createDocument({
    id: documentId,
    name: 'Design Studio Composition',
    width: plan.canvasWidth,
    height: plan.canvasHeight,
    layers: layers.map((item) => item.layer),
    activeLayerId: layers[layers.length - 1]!.layer.id,
    layoutFrames: gridLayoutFrame(plan, documentId),
  });
  return Object.freeze({
    code: 'prepared' as const,
    prepared: Object.freeze({
      document: documentValue,
      layers: Object.freeze(layers),
      textRenders: Object.freeze(textRenders),
      preparedBytes,
      plan,
    }),
  });
}
