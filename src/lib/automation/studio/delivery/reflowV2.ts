/**
 * Reflow a Design Spec V2 onto a different canvas.
 *
 * The output is a NEW `DesignCandidateSpecV2`, re-parsed before it is returned,
 * so an adaptation is a first-class specification that the compiler, the
 * evaluators and the checked publication path treat exactly like the original.
 * There is no "adaptation mode" downstream, which is what keeps an adaptation
 * editable rather than a flattened copy.
 *
 * Frames are permille of the canvas PER AXIS, so reusing permille numbers across
 * aspects is a non-uniform stretch. Reflow works in pixels and scales by the
 * contain ratio `min(Wt/Ws, Ht/Hs)` — the unique scale at which the whole source
 * composition still fits, so `proportional` is a behaviour rather than a gamble.
 * Type does NOT follow it: `DESIGN_TYPE_SIZE_REFERENCE_V2` pins `sizePm` to the
 * canvas MIN EDGE and the authored type scale is carried over unchanged, so type
 * scales by `min(Wt,Ht)/min(Ws,Hs)`. That divergence is reported as
 * `geometryScaleBp` and `typeScaleBp` and checked by the `type-scale-divergence`
 * class; rescaling the type scale to match would hide a design decision inside a
 * resize. See `.codex/dt7-delivery-matrix.md` § "Frames scale by the contain
 * ratio; the type divergence is measured".
 *
 * Round the EDGES, never the offset and the extent. V2 permille is quantized to
 * 10, so rounding `x` and `width` independently can add 10 permille to
 * `x + width` and push a frame that genuinely fitted outside the canvas.
 * Rounding both edges and taking the width as their difference makes containment
 * survive rounding by construction.
 *
 * `focalPm`, `radiusPm`, stroke `widthPm` and every `typeScale.sizePm` are
 * carried untouched: each is already relative to something reflow handles, so
 * rescaling would scale it twice. A frame that will not fit its new canvas is
 * refused with the element id — nothing is clamped into the page and no element
 * is dropped to make room; only a DECLARED `dropAt` removes one.
 */
import {
  DESIGN_LAYOUT_QUANTUM_V2,
  DESIGN_LAYOUT_UNITS_V2,
  parseDesignCandidateSpecV2,
  type DesignCandidateSpecV2,
  type DesignElementV2,
  type DesignFrameV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import {
  DESIGN_REFLOW_UNDECLARED_V2,
  designReflowDropsAtAspectV2,
  type DesignReflowAnchorV2,
  type DesignReflowGrowthV2,
  type DesignReflowRuleV2,
  type DesignReflowSpecV2,
} from './reflowSpecV2';

export const DESIGN_REFLOW_ENGINE_V2 = 'design-reflow-engine-v2' as const;

export type DesignReflowRefusalCodeV2 =
  | 'invalid-target-canvas'
  | 'reflow-out-of-canvas'
  | 'reflow-collapsed'
  | 'reflow-dropped-everything'
  | 'reflowed-spec-invalid';

export interface DesignReflowOutcomeV2 {
  readonly spec: DesignCandidateSpecV2;
  /** Elements omitted by a DECLARED `dropAt`, in spec order. */
  readonly droppedElementIds: readonly string[];
  /**
   * Elements that reflowed on the undeclared default. Non-empty means the
   * deliverable carries the `undeclared-reflow` flag: somebody has to look at it.
   */
  readonly undeclaredElementIds: readonly string[];
  /** True when the target aspect differs from the source's by more than 1 bp. */
  readonly aspectChanged: boolean;
  readonly sourceAspectBp: number;
  readonly targetAspectBp: number;
  /** The contain ratio every frame was scaled by, x 10000. */
  readonly geometryScaleBp: number;
  /** The min-edge ratio type effectively scaled by, x 10000. Equal on a pure resize. */
  readonly typeScaleBp: number;
}

export type ReflowDesignSpecResultV2 =
  | Readonly<{ readonly code: 'reflowed'; readonly outcome: DesignReflowOutcomeV2 }>
  | Readonly<{ readonly code: DesignReflowRefusalCodeV2; readonly elementId: string | null }>;

function refuse(code: DesignReflowRefusalCodeV2, elementId: string | null = null): ReflowDesignSpecResultV2 {
  return Object.freeze({ code, elementId });
}

/** Round a permille coordinate onto the grammar's quantum. */
function quantize(value: number): number {
  return Math.round(value / DESIGN_LAYOUT_QUANTUM_V2) * DESIGN_LAYOUT_QUANTUM_V2;
}

type AxisAnchorV2 = 'start' | 'middle' | 'end';

function horizontalAnchor(anchor: DesignReflowAnchorV2): AxisAnchorV2 {
  if (anchor === 'top-left' || anchor === 'left' || anchor === 'bottom-left') return 'start';
  if (anchor === 'top-right' || anchor === 'right' || anchor === 'bottom-right') return 'end';
  return 'middle';
}

function verticalAnchor(anchor: DesignReflowAnchorV2): AxisAnchorV2 {
  if (anchor === 'top-left' || anchor === 'top' || anchor === 'top-right') return 'start';
  if (anchor === 'bottom-left' || anchor === 'bottom' || anchor === 'bottom-right') return 'end';
  return 'middle';
}

function fillsAxis(growth: DesignReflowGrowthV2, axis: 'x' | 'y'): boolean {
  if (growth === 'fill') return true;
  return axis === 'x' ? growth === 'fill-width' : growth === 'fill-height';
}

interface AxisSolutionV2 {
  /** Quantized permille start edge. */
  readonly start: number;
  /** Quantized permille extent (`end - start`). */
  readonly extent: number;
  readonly contained: boolean;
}

/**
 * Solve one axis of one frame.
 *
 * `sourceExtent`/`sourceStart` are permille of the source canvas on this axis;
 * `sourceEdge`/`targetEdge` are that axis's pixel length. Everything in between
 * happens in pixels, which is the only space where "keeps its shape" means
 * anything.
 */
function solveAxis(input: Readonly<{
  readonly sourceStartPm: number;
  readonly sourceExtentPm: number;
  readonly sourceEdge: number;
  readonly targetEdge: number;
  readonly scale: number;
  readonly anchor: AxisAnchorV2;
  readonly fill: boolean;
}>): AxisSolutionV2 {
  const startPx = (input.sourceStartPm * input.sourceEdge) / DESIGN_LAYOUT_UNITS_V2;
  const extentPx = (input.sourceExtentPm * input.sourceEdge) / DESIGN_LAYOUT_UNITS_V2;
  const leadingInset = startPx * input.scale;
  const trailingInset = (input.sourceEdge - (startPx + extentPx)) * input.scale;

  let targetStart: number;
  let targetExtent: number;
  if (input.fill) {
    // Both insets are preserved, so the anchor has nothing left to decide on this
    // axis — stating that here rather than letting an anchor look meaningful.
    targetStart = leadingInset;
    targetExtent = input.targetEdge - leadingInset - trailingInset;
  } else {
    targetExtent = extentPx * input.scale;
    if (input.anchor === 'start') targetStart = leadingInset;
    else if (input.anchor === 'end') targetStart = input.targetEdge - trailingInset - targetExtent;
    else {
      const sourceCentreOffset = startPx + extentPx / 2 - input.sourceEdge / 2;
      targetStart = input.targetEdge / 2 + sourceCentreOffset * input.scale - targetExtent / 2;
    }
  }

  const startPm = quantize((targetStart * DESIGN_LAYOUT_UNITS_V2) / input.targetEdge);
  const endPm = quantize(((targetStart + targetExtent) * DESIGN_LAYOUT_UNITS_V2) / input.targetEdge);
  return {
    start: startPm,
    extent: endPm - startPm,
    contained: startPm >= 0 && endPm <= DESIGN_LAYOUT_UNITS_V2,
  };
}

type FrameSolutionV2 =
  | Readonly<{ readonly code: 'solved'; readonly frame: DesignFrameV2 }>
  | Readonly<{ readonly code: 'reflow-out-of-canvas' | 'reflow-collapsed' }>;

/** The contain ratio: the largest scale at which the whole source page fits. */
function containScale(
  source: Readonly<{ readonly width: number; readonly height: number }>,
  target: Readonly<{ readonly width: number; readonly height: number }>,
): number {
  return Math.min(target.width / source.width, target.height / source.height);
}

/** What the grammar's min-edge type reference does to type across the same move. */
function minEdgeScale(
  source: Readonly<{ readonly width: number; readonly height: number }>,
  target: Readonly<{ readonly width: number; readonly height: number }>,
): number {
  return Math.min(target.width, target.height) / Math.min(source.width, source.height);
}

function solveFrame(
  frame: DesignFrameV2,
  rule: Readonly<{ readonly anchor: DesignReflowAnchorV2; readonly growth: DesignReflowGrowthV2 }>,
  source: Readonly<{ readonly width: number; readonly height: number }>,
  target: Readonly<{ readonly width: number; readonly height: number }>,
): FrameSolutionV2 {
  const scale = containScale(source, target);
  const x = solveAxis({
    sourceStartPm: frame.x, sourceExtentPm: frame.width,
    sourceEdge: source.width, targetEdge: target.width, scale,
    anchor: horizontalAnchor(rule.anchor), fill: fillsAxis(rule.growth, 'x'),
  });
  const y = solveAxis({
    sourceStartPm: frame.y, sourceExtentPm: frame.height,
    sourceEdge: source.height, targetEdge: target.height, scale,
    anchor: verticalAnchor(rule.anchor), fill: fillsAxis(rule.growth, 'y'),
  });
  if (x.extent < DESIGN_LAYOUT_QUANTUM_V2 || y.extent < DESIGN_LAYOUT_QUANTUM_V2) {
    return Object.freeze({ code: 'reflow-collapsed' as const });
  }
  // Under the contain ratio an in-page frame maps to an in-page frame at every
  // anchor, so this is a guard against floating-point drift at the boundary
  // rather than a design outcome — and it is a REFUSAL rather than a clamp
  // because a frame nudged back inside is a frame nobody positioned.
  if (!x.contained || !y.contained) return Object.freeze({ code: 'reflow-out-of-canvas' as const });
  return Object.freeze({
    code: 'solved' as const,
    frame: Object.freeze({ x: x.start, y: y.start, width: x.extent, height: y.extent }),
  });
}

function aspectBp(width: number, height: number): number {
  return Math.round((width * 10_000) / height);
}

/**
 * The frame-carrying element kinds. A treatment is handled before this is called
 * — it has no frame — and narrowing the parameter says so at the type level
 * instead of leaving an unreachable branch to be trusted.
 */
type FramedDesignElementV2 = Exclude<DesignElementV2, { readonly kind: 'treatment' }>;

function reflowedElement(element: FramedDesignElementV2, frame: DesignFrameV2): unknown {
  if (element.kind === 'image') {
    return {
      id: element.id, kind: 'image', ref: element.ref, frame, fit: element.fit,
      focalPm: element.focalPm, radiusPm: element.radiusPm,
      opacityBp: element.opacityBp, blend: element.blend,
    };
  }
  if (element.kind === 'shape') {
    return {
      id: element.id, kind: 'shape', geometry: element.geometry, sides: element.sides, frame,
      radiusPm: element.radiusPm, fill: element.fill, stroke: element.stroke,
      opacityBp: element.opacityBp, blend: element.blend,
    };
  }
  return {
    id: element.id, kind: 'text', role: element.role, frame, align: element.align,
    valign: element.valign, wrap: element.wrap, maxLines: element.maxLines,
    runs: element.runs, opacityBp: element.opacityBp,
  };
}

/**
 * Reflow `spec` onto a target canvas.
 *
 * `reflow` may be `null`, which means NO element has declared behaviour: every
 * element reflows on the default and every element id lands in
 * `undeclaredElementIds`. That is a legal, honest outcome — a flagged one — and
 * it is what the acceptance path uses before anybody has authored rules.
 *
 * The adapted spec declares NO artboards. DT6c did not ship, so a multi-board
 * document does not exist; the deliverable SET is the board set, one document
 * each. Carrying the source's artboard list would also make DT1's compiler refuse
 * every adaptation, because a declared primary board must match the canvas and
 * the canvas is the thing that just changed.
 */
export function reflowDesignSpecV2(input: Readonly<{
  readonly spec: DesignCandidateSpecV2;
  readonly reflow: DesignReflowSpecV2 | null;
  readonly targetWidth: number;
  readonly targetHeight: number;
}>): ReflowDesignSpecResultV2 {
  const { spec } = input;
  if (!Number.isSafeInteger(input.targetWidth) || !Number.isSafeInteger(input.targetHeight)
    || input.targetWidth < 1 || input.targetHeight < 1) {
    return refuse('invalid-target-canvas');
  }
  const source = { width: spec.canvas.width, height: spec.canvas.height };
  const target = { width: input.targetWidth, height: input.targetHeight };
  const targetAspectBp = aspectBp(target.width, target.height);
  const sourceAspectBp = aspectBp(source.width, source.height);

  const rules = new Map<string, DesignReflowRuleV2>(
    (input.reflow?.rules ?? []).map((rule) => [rule.elementId, rule]),
  );

  const elements: unknown[] = [];
  const dropped: string[] = [];
  const undeclared: string[] = [];
  const keptTextIds = new Set<string>();

  for (const element of spec.elements) {
    if (element.kind === 'treatment') {
      // Document-wide and frameless: nothing to reflow, and the grammar already
      // guarantees it is last, so pushing it here keeps it last.
      elements.push({ id: element.id, kind: 'treatment', look: element.look, opacityBp: element.opacityBp });
      continue;
    }
    const rule = rules.get(element.id);
    if (rule && designReflowDropsAtAspectV2(rule, targetAspectBp)) {
      dropped.push(element.id);
      continue;
    }
    if (!rule) undeclared.push(element.id);
    const solved = solveFrame(element.frame, rule ?? DESIGN_REFLOW_UNDECLARED_V2, source, target);
    if (solved.code !== 'solved') return refuse(solved.code, element.id);
    if (element.kind === 'text') keptTextIds.add(element.id);
    elements.push(reflowedElement(element, solved.frame));
  }

  if (elements.length === 0) return refuse('reflow-dropped-everything');

  const reflowed = parseDesignCandidateSpecV2({
    version: spec.version,
    kind: spec.kind,
    briefDigest: spec.briefDigest,
    brandKitDigest: spec.brandKitDigest,
    referenceBoardDigest: spec.referenceBoardDigest,
    source: { sourceDigest: spec.source.sourceDigest, sourceRevision: spec.source.sourceRevision },
    directionDigest: spec.directionDigest,
    canvas: { width: target.width, height: target.height, artboards: [] },
    grid: spec.grid,
    palette: spec.palette,
    typeScale: spec.typeScale,
    background: spec.background,
    elements,
    rationale: {
      direction: spec.rationale.direction,
      // A hierarchy entry for a dropped element would name an element that is not
      // there, which the parser refuses — and rightly: the reading order of an
      // adaptation is the order of the elements it actually has.
      hierarchy: spec.rationale.hierarchy.filter((id) => keptTextIds.has(id)),
      risks: spec.rationale.risks,
    },
  });
  // Not expected to fire for a spec the parser already admitted: the reflow only
  // moves frames and removes elements. It is checked rather than asserted because
  // the alternative is handing an invalid record to the compiler and calling it a
  // render failure.
  if (!reflowed) return refuse('reflowed-spec-invalid');

  return Object.freeze({
    code: 'reflowed' as const,
    outcome: Object.freeze({
      spec: reflowed,
      droppedElementIds: Object.freeze(dropped),
      undeclaredElementIds: Object.freeze(undeclared),
      aspectChanged: Math.abs(sourceAspectBp - targetAspectBp) > 1,
      sourceAspectBp,
      targetAspectBp,
      geometryScaleBp: Math.round(containScale(source, target) * 10_000),
      typeScaleBp: Math.round(minEdgeScale(source, target) * 10_000),
    }),
  });
}
