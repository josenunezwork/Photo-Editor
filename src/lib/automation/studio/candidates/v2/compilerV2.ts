/**
 * Design Spec V2 candidate compiler (DT1).
 *
 * V1's compiler turns five authored frames into four inert steps. This one turns
 * a `DesignCandidateSpecV2` into a **materialization plan**: every permille frame
 * mapped to pixels through one shared mapping, every colour and font resolved to
 * a literal against a stated context, every line of copy resolved against a
 * stated brief, the RGBA byte cost computed exactly, and everything the preparer
 * cannot build refused here rather than surfacing later as a render failure.
 *
 * It is the same bargain V1 struck for the same reason: without a compile-time
 * budget the grammar admits compositions the preparer must refuse, and the
 * caller is told "the render failed" when the truthful answer is "this
 * composition is not supported".
 *
 * Two properties are load-bearing:
 *
 * 1. **Refusal, never repair.** Every failure is whole-spec, carries a closed
 *    code, and carries the element id it is about (`null` for a whole-spec
 *    fact). Nothing is clamped, defaulted, substituted or truncated — a spec
 *    naming a brand slot the kit does not hold is refused, not painted grey.
 * 2. **No authority.** The plan is data. Nothing here opens a document,
 *    publishes, writes storage, calls a provider or touches the network, and
 *    being handed a plan grants nothing. Binding a plan to the one-use
 *    activation capability is a later, separate decision.
 */
import type { BlendMode } from '@/model/types';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { STUDIO_PREPARATION_LIMITS_V1 } from '@/lib/automation/studio/preparationLimits';
import {
  DESIGN_RESOLUTION_V2,
  designColorWithAlphaV2,
  resolveDesignColorV2,
  resolveDesignCopyV2,
  resolveDesignFontV2,
  type DesignCopySourceV2,
  type DesignResolutionContextV2,
} from '@/lib/automation/studio/grammar/designResolutionV2';
import {
  digestDesignCandidateSpecV2,
  parseDesignCandidateSpecV2,
  type DesignBlendModeV2,
  type DesignCandidateSpecV2,
  type DesignFillV2,
  type DesignImageRefV2,
  type DesignLookV2,
  type DesignPaletteTokenIdV2,
  type DesignRationaleV2,
  type DesignShapeGeometryV2,
  type DesignStrokeAlignV2,
  type DesignStrokeDashV2,
  type DesignTextAlignV2,
  type DesignTextElementV2,
  type DesignTextRoleV2,
  type DesignTextValignV2,
  type DesignTextWrapV2,
  type DesignTypeStepIdV2,
  type StudioDigestV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import { designCornerRadiusPixelsV2, mixDesignColorsInLinearV2 } from './shapeGeometryV2';
import { mapDesignFrameToPixelsV2, mapDesignMinEdgePermilleToPixelsV2, type DesignPixelFrameV2 } from './frameMappingV2';

export const DESIGN_CANDIDATE_COMPILER_V2 = 'design-candidate-compiler-v2' as const;

/**
 * The V2 blend union mapped onto the editor's, exhaustively.
 *
 * A `Record` keyed by the grammar's union rather than a cast: the editor union
 * carries thirty-odd modes and the grammar carries eight on purpose, so the day
 * either side moves this is a compile error instead of a mode that silently
 * composites as `normal`.
 */
const BLEND_MODES_V2: Readonly<Record<DesignBlendModeV2, BlendMode>> = Object.freeze({
  normal: 'normal',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  'soft-light': 'soft-light',
  'hard-light': 'hard-light',
  darken: 'darken',
  lighten: 'lighten',
});

/**
 * What the shipped substrate cannot yet express, named rather than dropped.
 *
 * Every id here has an owner in the north star: gradients, stroke alignment and
 * dashes are DT6b; per-run line height is DT6a; artboards and the baseline grid
 * are DT6c. When a sub-lane lands, its id leaves this union and the fallback
 * stops being emitted — which is a diff, not an archaeology exercise.
 */
export type DesignSubstrateGapIdV2 =
  | 'gradient-fill'
  | 'stroke-align'
  | 'stroke-dash'
  | 'per-run-line-height'
  | 'baseline-grid'
  | 'adaptation-artboards';

/** What was rendered instead. Closed, so a consumer can render it as a legend. */
export type DesignSubstrateFallbackIdV2 =
  | 'solid-gradient-mean'
  | 'centre-aligned-stroke'
  | 'solid-stroke'
  | 'first-step-line-height'
  | 'no-baseline-grid'
  | 'primary-artboard-only';

export interface DesignSubstrateNoteV2 {
  /** The spec element this is about, or `null` for a whole-composition fact. */
  readonly elementId: string | null;
  readonly gap: DesignSubstrateGapIdV2;
  readonly fallback: DesignSubstrateFallbackIdV2;
}

export type DesignCompileRefusalCodeV2 =
  | 'invalid-spec'
  | 'invalid-brief'
  | 'canvas-over-limit'
  | 'unsupported-artboard'
  | 'unsupported-grid'
  | 'unresolvable-color'
  | 'unresolvable-font'
  | 'unresolvable-copy'
  | 'missing-document-image'
  | 'missing-reference-image'
  | 'unsupported-frame'
  | 'unsupported-type-size'
  | 'unsupported-type-weight'
  | 'unsupported-max-lines'
  | 'invisible-element'
  | 'over-byte-budget'
  | 'spec-digest-over-budget';

/** A palette token after resolution: the literal a spec was never allowed to say. */
export interface DesignPlanColorV2 {
  readonly hex: string;
  readonly alphaBp: number;
}

export interface DesignPlanGridV2 {
  readonly columns: number;
  readonly gutterPx: number;
  readonly marginXPx: number;
  readonly marginYPx: number;
}

export type DesignPlanBackgroundV2 =
  | Readonly<{ readonly kind: 'none' }>
  | Readonly<{ readonly kind: 'color'; readonly token: DesignPaletteTokenIdV2; readonly color: DesignPlanColorV2 }>;

export interface DesignPlanImageElementV2 {
  readonly kind: 'image';
  readonly id: string;
  readonly ref: DesignImageRefV2;
  readonly frame: DesignPixelFrameV2;
  readonly fit: 'cover' | 'contain';
  /** Permille of the source AND of the frame; the fit aligns the two. */
  readonly focal: Readonly<{ readonly x: number; readonly y: number }> | null;
  readonly radiusPx: number;
  readonly opacity: number;
  readonly blend: BlendMode;
}

export type DesignPlanFillV2 =
  | Readonly<{ readonly kind: 'solid'; readonly color: DesignPlanColorV2 }>
  | Readonly<{
    readonly kind: 'gradient';
    readonly gradient: 'linear' | 'radial';
    readonly from: DesignPlanColorV2;
    readonly to: DesignPlanColorV2;
    /** Whole degrees for a linear gradient; `null` for a radial one. */
    readonly angleDeg: number | null;
    /** The stated fallback actually rendered until DT6b lands. */
    readonly rendered: DesignPlanColorV2;
  }>;

export interface DesignPlanStrokeV2 {
  readonly color: DesignPlanColorV2;
  readonly widthPx: number;
  readonly align: DesignStrokeAlignV2;
  readonly dash: DesignStrokeDashV2;
}

export interface DesignPlanShapeElementV2 {
  readonly kind: 'shape';
  readonly id: string;
  readonly geometry: DesignShapeGeometryV2;
  readonly sides: number | null;
  readonly frame: DesignPixelFrameV2;
  readonly radiusPx: number;
  readonly fill: DesignPlanFillV2;
  readonly stroke: DesignPlanStrokeV2 | null;
  readonly opacity: number;
  readonly blend: BlendMode;
}

export interface DesignPlanTextRunV2 {
  readonly text: string;
  /** `#rrggbb`, or `#rrggbbaa` when the palette token is not fully opaque. */
  readonly color: string;
  readonly fontFamily: string;
  readonly fontSizePx: number;
  readonly letterSpacingPx: number;
  readonly fontWeight: number;
  readonly italic: boolean;
  readonly step: DesignTypeStepIdV2;
  /** True when the copy was written by the author rather than taken from the brief. */
  readonly authored: boolean;
}

export interface DesignPlanTextElementV2 {
  readonly kind: 'text';
  readonly id: string;
  readonly role: DesignTextRoleV2;
  readonly frame: DesignPixelFrameV2;
  readonly align: DesignTextAlignV2;
  readonly valign: DesignTextValignV2;
  readonly wrap: DesignTextWrapV2;
  readonly maxLines: number | null;
  readonly runs: readonly DesignPlanTextRunV2[];
  /** Layer-default size and leading; the first run's step, which runs inherit from. */
  readonly fontSizePx: number;
  readonly lineHeight: number;
  readonly xPx: number;
  readonly boxWidthPx: number | null;
  readonly boxHeightPx: number | null;
  readonly overflow: 'visible' | 'clip' | 'auto-fit';
  readonly opacity: number;
}

export interface DesignPlanTreatmentElementV2 {
  readonly kind: 'treatment';
  readonly id: string;
  readonly look: DesignLookV2;
  readonly opacity: number;
}

export type DesignPlanElementV2 =
  | DesignPlanImageElementV2
  | DesignPlanShapeElementV2
  | DesignPlanTextElementV2
  | DesignPlanTreatmentElementV2;

export interface DesignMaterializationPlanV2 {
  readonly version: typeof DESIGN_CANDIDATE_COMPILER_V2;
  readonly kind: 'design-materialization-plan-v2';
  readonly specDigest: StudioDigestV2;
  /**
   * Identity of the *values* this plan resolved to.
   *
   * The spec digest alone cannot say which poster a plan is: the same
   * specification against a different brand kit is a different design, and ADR
   * 0040's whole argument is that this must not happen silently. Two plans that
   * share a spec digest and differ here differ in their palette, their fonts or
   * their references, and a reader can see that without holding either kit.
   */
  readonly resolutionDigest: StudioDigestV2;
  readonly source: DesignCandidateSpecV2['source'];
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly background: DesignPlanBackgroundV2;
  readonly grid: DesignPlanGridV2 | null;
  /** Array order IS z-order, bottom to top; the background sits below index 0. */
  readonly elements: readonly DesignPlanElementV2[];
  /** Every declared token after resolution, in declaration order. */
  readonly palette: readonly Readonly<{ readonly id: DesignPaletteTokenIdV2; readonly color: DesignPlanColorV2 }>[];
  readonly plannedBytes: number;
  readonly substratePending: readonly DesignSubstrateNoteV2[];
  readonly rationale: DesignRationaleV2;
}

export type CompileDesignCandidateResultV2 =
  | Readonly<{ readonly code: 'compiled'; readonly plan: DesignMaterializationPlanV2 }>
  | Readonly<{ readonly code: DesignCompileRefusalCodeV2; readonly elementId: string | null }>;

function refuse(code: DesignCompileRefusalCodeV2, elementId: string | null = null): CompileDesignCandidateResultV2 {
  return Object.freeze({ code, elementId });
}

/** Resolved type step: everything a run needs that does not vary per run. */
interface ResolvedTypeStepV2 {
  readonly sizePx: number;
  readonly lineHeight: number;
  readonly trackingBp: number;
  readonly weight: number;
  readonly fontFamily: string;
}

function exactRgbaBytes(width: number, height: number): number | null {
  const bytes = width * height * 4;
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

/**
 * Compile one V2 specification into a materialization plan.
 *
 * `hasDocumentSource` is a boolean rather than the pixels themselves: the
 * compiler must be able to refuse an image element that names the document
 * composite when there is none, and it has no business holding megabytes to
 * answer a yes/no question. Reference pixels ride in the context because the
 * same question has to be asked per digest.
 */
export async function compileDesignCandidateV2(input: Readonly<{
  readonly spec: unknown;
  readonly brief: DesignCopySourceV2 | null;
  readonly context: DesignResolutionContextV2;
  readonly hasDocumentSource: boolean;
}>): Promise<CompileDesignCandidateResultV2> {
  const spec = parseDesignCandidateSpecV2(input.spec);
  if (!spec) return refuse('invalid-spec');
  const brief = input.brief;
  if (!brief || typeof brief.objective !== 'string' || !Array.isArray(brief.hierarchy) || !Array.isArray(brief.requiredCopy)) {
    return refuse('invalid-brief');
  }

  const limits = STUDIO_PREPARATION_LIMITS_V1;
  const canvasWidth = spec.canvas.width;
  const canvasHeight = spec.canvas.height;
  if (canvasWidth > limits.maxCanvasEdge || canvasHeight > limits.maxCanvasEdge
    || canvasWidth * canvasHeight > limits.maxCanvasPixels) return refuse('canvas-over-limit');

  const substrate: DesignSubstrateNoteV2[] = [];

  // An artboard list that names a primary of different dimensions than the
  // canvas is two answers to one question. Until DT6c ships artboards, the
  // canvas IS the primary board, and picking one of the two silently is exactly
  // the repair this compiler does not do.
  const primary = spec.canvas.artboards.find((board) => board.role === 'primary');
  if (primary && (primary.width !== canvasWidth || primary.height !== canvasHeight)) {
    return refuse('unsupported-artboard', primary.id);
  }
  if (spec.canvas.artboards.some((board) => board.role === 'adaptation')) {
    substrate.push(Object.freeze({ elementId: null, gap: 'adaptation-artboards' as const, fallback: 'primary-artboard-only' as const }));
  }

  const palette = new Map<DesignPaletteTokenIdV2, DesignPlanColorV2>();
  for (const token of spec.palette.tokens) {
    const hex = resolveDesignColorV2(token.from, input.context);
    if (!hex) return refuse('unresolvable-color');
    palette.set(token.id, Object.freeze({ hex, alphaBp: token.alphaBp }));
  }

  const steps = new Map<DesignTypeStepIdV2, ResolvedTypeStepV2>();
  for (const step of spec.typeScale.steps) {
    const fontFamily = resolveDesignFontV2(step.font, input.context);
    if (!fontFamily) return refuse('unresolvable-font');
    const sizePx = mapDesignMinEdgePermilleToPixelsV2(step.sizePm, canvasWidth, canvasHeight);
    // A step that rounds away to nothing is a type scale this canvas cannot
    // carry; rendering it at a floor of 1 px would be a size nobody authored.
    if (sizePx < 1) return refuse('unsupported-type-size');
    steps.set(step.id, Object.freeze({
      sizePx,
      lineHeight: step.lineHeightBp / 10_000,
      trackingBp: step.trackingBp,
      weight: step.weight,
      fontFamily,
    }));
  }

  const background = ((): DesignPlanBackgroundV2 | 'invisible' => {
    if (spec.background.kind === 'none') return Object.freeze({ kind: 'none' as const });
    const color = palette.get(spec.background.token)!;
    // A fully transparent background is `kind: 'none'` said dishonestly, and a
    // reader that trusted the declaration would look for a ground that is not
    // there.
    if (color.alphaBp === 0) return 'invisible';
    return Object.freeze({ kind: 'color' as const, token: spec.background.token, color });
  })();
  if (background === 'invisible') return refuse('invisible-element');

  const grid = compileGrid(spec, canvasWidth, canvasHeight);
  if (grid === 'unsupported') return refuse('unsupported-grid');
  if (spec.grid && spec.grid.baselinePm !== null) {
    substrate.push(Object.freeze({ elementId: null, gap: 'baseline-grid' as const, fallback: 'no-baseline-grid' as const }));
  }

  let plannedBytes = 0;
  const addBytes = (width: number, height: number): boolean => {
    const bytes = exactRgbaBytes(width, height);
    if (bytes === null || !Number.isSafeInteger(plannedBytes + bytes)) return false;
    plannedBytes += bytes;
    return plannedBytes <= limits.maxPreparedBytes;
  };
  if (background.kind === 'color' && !addBytes(canvasWidth, canvasHeight)) return refuse('over-byte-budget');

  const elements: DesignPlanElementV2[] = [];
  for (const element of spec.elements) {
    if (element.kind === 'treatment') {
      if (element.opacityBp === 0) return refuse('invisible-element', element.id);
      elements.push(Object.freeze({
        kind: 'treatment' as const, id: element.id, look: element.look, opacity: element.opacityBp / 10_000,
      }));
      continue;
    }

    const frame = mapDesignFrameToPixelsV2(element.frame, canvasWidth, canvasHeight);
    if (!frame) return refuse('unsupported-frame', element.id);
    if (element.opacityBp === 0) return refuse('invisible-element', element.id);
    if (!addBytes(frame.width, frame.height)) return refuse('over-byte-budget', element.id);

    if (element.kind === 'image') {
      if (element.ref.source === 'document' && !input.hasDocumentSource) return refuse('missing-document-image', element.id);
      if (element.ref.source === 'reference' && !input.context.referencePixels.has(element.ref.digest)) {
        return refuse('missing-reference-image', element.id);
      }
      elements.push(Object.freeze({
        kind: 'image' as const,
        id: element.id,
        ref: element.ref,
        frame,
        fit: element.fit,
        focal: element.focalPm ? Object.freeze({ x: element.focalPm.x, y: element.focalPm.y }) : null,
        radiusPx: designCornerRadiusPixelsV2(element.radiusPm, frame.width, frame.height),
        opacity: element.opacityBp / 10_000,
        blend: BLEND_MODES_V2[element.blend],
      }));
      continue;
    }

    if (element.kind === 'shape') {
      const fill = compileFill(element.fill, palette, element.id, substrate);
      const stroke = element.stroke
        ? Object.freeze({
          color: Object.freeze({
            hex: palette.get(element.stroke.token)!.hex,
            alphaBp: Math.round((palette.get(element.stroke.token)!.alphaBp * element.stroke.alphaBp) / 10_000),
          }),
          widthPx: mapDesignMinEdgePermilleToPixelsV2(element.stroke.widthPm, canvasWidth, canvasHeight),
          align: element.stroke.align,
          dash: element.stroke.dash,
        })
        : null;
      if (stroke && stroke.align !== 'center') {
        substrate.push(Object.freeze({ elementId: element.id, gap: 'stroke-align' as const, fallback: 'centre-aligned-stroke' as const }));
      }
      if (stroke && stroke.dash !== 'solid') {
        substrate.push(Object.freeze({ elementId: element.id, gap: 'stroke-dash' as const, fallback: 'solid-stroke' as const }));
      }
      const strokePaints = stroke !== null && stroke.widthPx > 0 && stroke.color.alphaBp > 0;
      const fillPaints = element.geometry !== 'line'
        && (fill.kind === 'solid' ? fill.color.alphaBp : fill.rendered.alphaBp) > 0;
      // A shape that paints nothing is a spec that says nothing. A line is the
      // sharp case — it has no interior, so without a stroke it is invisible by
      // construction rather than by an unlucky alpha.
      if (!strokePaints && !fillPaints) return refuse('invisible-element', element.id);
      elements.push(Object.freeze({
        kind: 'shape' as const,
        id: element.id,
        geometry: element.geometry,
        sides: element.sides,
        frame,
        radiusPx: designCornerRadiusPixelsV2(element.radiusPm, frame.width, frame.height),
        fill,
        stroke,
        opacity: element.opacityBp / 10_000,
        blend: BLEND_MODES_V2[element.blend],
      }));
      continue;
    }

    const compiled = compileText(element, frame, steps, palette, brief, substrate);
    if (typeof compiled === 'string') return refuse(compiled, element.id);
    elements.push(compiled);
  }

  const [specDigest, resolutionDigest] = await Promise.all([
    digestSpec(spec),
    digestResolution(spec, palette, steps, input.context),
  ]);
  // DT0's canonical-JSON budget bounds a specification at 1024 nodes, and a
  // maximal text-heavy V2 spec can exceed it. That is a real ceiling, so it is
  // reported as its own refusal rather than thrown out of a compile: a caller
  // told "over the digest budget" can shorten the spec, one told "invalid" cannot.
  if (specDigest === null) return refuse('spec-digest-over-budget');

  return Object.freeze({
    code: 'compiled' as const,
    plan: Object.freeze({
      version: DESIGN_CANDIDATE_COMPILER_V2,
      kind: 'design-materialization-plan-v2' as const,
      specDigest,
      resolutionDigest,
      source: spec.source,
      canvasWidth,
      canvasHeight,
      background,
      grid,
      elements: Object.freeze(elements),
      palette: Object.freeze(spec.palette.tokens.map((token) => Object.freeze({ id: token.id, color: palette.get(token.id)! }))),
      plannedBytes,
      substratePending: Object.freeze(substrate),
      rationale: spec.rationale,
    }),
  });
}

/**
 * A grid is materialized as a real `LayoutFrame`, which is guide metadata and
 * paints nothing. `normalizeLayoutFrames` clamps margins to half the edge and a
 * gutter to what the columns leave — so the same arithmetic is checked here and
 * a grid that would be clamped is refused instead. A grid silently renormalized
 * on the way into a document is a grid the designer never drew.
 */
function compileGrid(spec: DesignCandidateSpecV2, canvasWidth: number, canvasHeight: number): DesignPlanGridV2 | null | 'unsupported' {
  const grid = spec.grid;
  if (!grid) return null;
  const marginXPx = Math.round((grid.marginPm * canvasWidth) / 10_000);
  const marginYPx = Math.round((grid.marginPm * canvasHeight) / 10_000);
  const gutterPx = Math.round((grid.gutterPm * canvasWidth) / 10_000);
  if (marginXPx > Math.floor(canvasWidth / 2) || marginYPx > Math.floor(canvasHeight / 2)) return 'unsupported';
  if (grid.columns === 1) return gutterPx === 0 ? Object.freeze({ columns: 1, gutterPx: 0, marginXPx, marginYPx }) : 'unsupported';
  const contentWidth = Math.max(1, canvasWidth - marginXPx - marginXPx);
  const maximumGutter = Math.max(0, Math.floor((contentWidth - grid.columns) / (grid.columns - 1)));
  if (gutterPx > maximumGutter) return 'unsupported';
  return Object.freeze({ columns: grid.columns, gutterPx, marginXPx, marginYPx });
}

function compileFill(
  fill: DesignFillV2,
  palette: ReadonlyMap<DesignPaletteTokenIdV2, DesignPlanColorV2>,
  elementId: string,
  substrate: DesignSubstrateNoteV2[],
): DesignPlanFillV2 {
  if (fill.kind === 'solid') {
    const token = palette.get(fill.token)!;
    return Object.freeze({
      kind: 'solid' as const,
      color: Object.freeze({ hex: token.hex, alphaBp: Math.round((token.alphaBp * fill.alphaBp) / 10_000) }),
    });
  }
  const from = palette.get(fill.fromToken)!;
  const to = palette.get(fill.toToken)!;
  const alphaBp = Math.round((((from.alphaBp + to.alphaBp) / 2) * fill.alphaBp) / 10_000);
  substrate.push(Object.freeze({ elementId, gap: 'gradient-fill' as const, fallback: 'solid-gradient-mean' as const }));
  return Object.freeze({
    kind: 'gradient' as const,
    gradient: fill.kind === 'linear-gradient' ? ('linear' as const) : ('radial' as const),
    from: Object.freeze({ hex: from.hex, alphaBp: from.alphaBp }),
    to: Object.freeze({ hex: to.hex, alphaBp: to.alphaBp }),
    angleDeg: fill.kind === 'linear-gradient' ? fill.angleDeg : null,
    rendered: Object.freeze({ hex: mixDesignColorsInLinearV2(from.hex, to.hex), alphaBp }),
  });
}

/**
 * Compile one text element, or return the refusal code it earns.
 *
 * The three wrap modes are three genuinely different substrate states rather
 * than three names for one: `box` is a wrap box that clips, `autofit` is the
 * deterministic shrink, and `clip` is point text that does not reflow at all.
 * That is what makes overflow a *measured* state in the render summary instead
 * of a silent auto-fit, which is the defect DT3's copy-fit evaluator exists to
 * catch and cannot catch if the renderer has already hidden it.
 */
function compileText(
  element: DesignTextElementV2,
  frame: DesignPixelFrameV2,
  steps: ReadonlyMap<DesignTypeStepIdV2, ResolvedTypeStepV2>,
  palette: ReadonlyMap<DesignPaletteTokenIdV2, DesignPlanColorV2>,
  brief: DesignCopySourceV2,
  substrate: DesignSubstrateNoteV2[],
): DesignPlanTextElementV2 | DesignCompileRefusalCodeV2 {
  const boxed = element.wrap !== 'clip';
  // Point text has no box to shorten, so "at most N lines" has nothing to bind
  // to. Ignoring it would be a repair, so it is refused and stated.
  if (!boxed && element.maxLines !== null) return 'unsupported-max-lines';

  const runs: DesignPlanTextRunV2[] = [];
  for (const run of element.runs) {
    const step = steps.get(run.step)!;
    const text = resolveDesignCopyV2(run, brief);
    if (text === null) return 'unresolvable-copy';
    const weight = step.weight + run.weightDelta;
    // The grammar bounds the step and the delta separately, so their sum can
    // leave the 100..900 ladder. Clamping would silently render a weight the
    // author did not choose, at a size that no longer matches the scale.
    if (weight < 100 || weight > 900) return 'unsupported-type-weight';
    const token = palette.get(run.token)!;
    runs.push(Object.freeze({
      text,
      color: designColorWithAlphaV2(token.hex, token.alphaBp),
      fontFamily: step.fontFamily,
      fontSizePx: step.sizePx,
      letterSpacingPx: (step.trackingBp * step.sizePx) / 10_000,
      fontWeight: weight,
      italic: run.italic,
      step: run.step,
      authored: run.textSource === 'authored',
    }));
  }

  const opaque = element.runs.some((run) => palette.get(run.token)!.alphaBp > 0);
  const hasInk = runs.some((run) => run.text.trim().length > 0);
  if (!opaque || !hasInk) return 'invisible-element';

  const first = steps.get(element.runs[0]!.step)!;
  // `TextRunStyle` deliberately has no line height — leading is a paragraph
  // property, not a run one (ADR 0039). A text element whose runs come from
  // steps with different leading therefore renders on the first step's, and
  // says so rather than pretending the other steps' leading was honoured.
  if (element.runs.some((run) => steps.get(run.step)!.lineHeight !== first.lineHeight)) {
    substrate.push(Object.freeze({ elementId: element.id, gap: 'per-run-line-height' as const, fallback: 'first-step-line-height' as const }));
  }

  const lineBoxPx = first.sizePx * first.lineHeight;
  // CEIL, not round. The renderer fits whole line boxes into the box by floor
  // division, so a box even a fraction of a pixel short of N line boxes holds
  // N-1 lines. `Math.round` produces exactly that whenever N x lineBox has a
  // fractional part below .5 — "at most 3 lines" silently painting 2, and
  // reporting the missing line as a clip the author never asked for. Ceiling
  // the box keeps `maxLines` an upper bound the renderer can actually reach;
  // the frame clamp below still stops it exceeding the authored frame.
  const boxHeightPx = !boxed ? null
    : element.maxLines === null ? frame.height
      : Math.max(1, Math.min(frame.height, Math.ceil(element.maxLines * lineBoxPx)));
  const xPx = boxed ? 0 : element.align === 'center' ? frame.width / 2 : element.align === 'right' ? frame.width : 0;

  return Object.freeze({
    kind: 'text' as const,
    id: element.id,
    role: element.role,
    frame,
    align: element.align,
    valign: element.valign,
    wrap: element.wrap,
    maxLines: element.maxLines,
    runs: Object.freeze(runs),
    fontSizePx: first.sizePx,
    lineHeight: first.lineHeight,
    xPx,
    boxWidthPx: boxed ? frame.width : null,
    boxHeightPx,
    overflow: element.wrap === 'autofit' ? ('auto-fit' as const) : element.wrap === 'box' ? ('clip' as const) : ('visible' as const),
    opacity: element.opacityBp / 10_000,
  });
}

/** `null` when the spec is valid but larger than the canonical-JSON node budget. */
async function digestSpec(spec: DesignCandidateSpecV2): Promise<StudioDigestV2 | null> {
  try {
    return await digestDesignCandidateSpecV2(spec);
  } catch {
    return null;
  }
}

/**
 * Digest the resolved values, not the references that produced them.
 *
 * Flat, sorted and small on purpose: this record has to canonicalize for every
 * spec the parser admits, so it carries one entry per declared token, one per
 * declared step, and the sorted reference digests actually consulted.
 */
async function digestResolution(
  spec: DesignCandidateSpecV2,
  palette: ReadonlyMap<DesignPaletteTokenIdV2, DesignPlanColorV2>,
  steps: ReadonlyMap<DesignTypeStepIdV2, ResolvedTypeStepV2>,
  context: DesignResolutionContextV2,
): Promise<StudioDigestV2> {
  const references = new Set<string>();
  for (const token of spec.palette.tokens) if (token.from.source === 'reference') references.add(token.from.digest);
  for (const element of spec.elements) if (element.kind === 'image' && element.ref.source === 'reference') references.add(element.ref.digest);
  return digestCanonicalJson({
    version: DESIGN_RESOLUTION_V2,
    kit: context.kit !== null,
    palette: spec.palette.tokens.map((token) => ({
      id: token.id, hex: palette.get(token.id)!.hex, alphaBp: palette.get(token.id)!.alphaBp,
    })),
    fonts: spec.typeScale.steps.map((step) => ({
      id: step.id, family: steps.get(step.id)!.fontFamily, sizePx: steps.get(step.id)!.sizePx,
    })),
    references: [...references].sort(),
  }, AUTOMATION_CORE_BUDGETS.parser, { domain: DESIGN_CANDIDATE_COMPILER_V2 });
}
