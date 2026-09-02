/**
 * The layout, brand and hierarchy half of the DT3 evaluators.
 *
 * These read the specification's geometry rather than the render, because a
 * frame edge is authored data and measuring it off a rasterized preview would
 * only add quantization noise to a number we already know exactly.
 *
 * Every evaluator here obeys the two rules the lane is built on:
 *
 * - **A finding is emitted only when something was actually measured.** No grid
 *   means no grid finding; one gap means no rhythm finding; an unresolvable
 *   colour means no palette finding. A `pass` that stands for "we did not look"
 *   is the exact defect DT3 exists to delete from `qaFor`.
 * - **Every threshold is cited where it is defined**, and one with no standard
 *   behind it says "project convention" in as many words.
 */
import {
  DESIGN_LAYOUT_QUANTUM_V2, DESIGN_LAYOUT_UNITS_V2,
  type DesignFrameV2, type DesignTextElementV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import { deltaE2000Srgb8 } from '@/lib/automation/agent/agentColorDifference';
import { parseDesignHexColorV1 } from './designColorMetrics';
import {
  createDesignFindingV1, type DesignEvaluatorInputV1, type DesignEvaluatorRegistrationV1,
  type DesignFindingSeverityV1, type DesignFindingV1,
} from './evaluatorPort';
import {
  createDesignCoverageGridV1, designCoverageBpV1, markDesignCoverageV1,
  assertDesignRenderSampleV1,
} from './designRenderSampling';
import {
  designElementTokensV1, designPlacedElementsV1, designTextElementsV1, designTextSizeV1,
  resolveDesignTokenColorV1,
} from './designSpecGeometry';

/**
 * Alignment tolerance, in permille of the canvas edge. Four coordinate quanta —
 * the grammar quantizes geometry to 10 permille, so 40 is the smallest tolerance
 * that admits a designer nudging a frame by a quantum or two without calling it
 * a new alignment. **Project convention**: no standard defines "aligned", and
 * pretending otherwise would be worse than saying where the number came from.
 */
export const DESIGN_ALIGNMENT_TOLERANCE_PM_V1 = 4 * DESIGN_LAYOUT_QUANTUM_V2;

/**
 * Safe-area fallback when a spec declares no grid: 500 permille (5%). This is
 * the inset the shipped Studio QA class asserted as a hard-coded boolean, and
 * it is the common print trim-safety margin. DT3 keeps the number and starts
 * measuring the actual inset instead of returning pass/fail.
 */
export const DESIGN_DEFAULT_SAFE_AREA_PM_V1 = 500;

/**
 * Brand colour tolerances in CIEDE2000. ΔE00 ≈ 1 is the just-noticeable
 * difference for an observer comparing two patches side by side; ΔE00 ≤ 2 is the
 * tolerance brand reproduction is normally specified at (ISO 12647 press
 * practice). Above ΔE00 5 the two colours read as different colours, not as a
 * reproduction of the same one.
 */
export const DESIGN_PALETTE_MATCH_DELTA_E_BP_V1 = 200;
export const DESIGN_PALETTE_DRIFT_DELTA_E_BP_V1 = 500;

/**
 * Hierarchy step ratios in bp (10000 = 1.0x). 1.2x is the minor third of the
 * classic modular type scale; below roughly 1.125x two sizes stop reading as a
 * step and start reading as an accident. **Design convention**, not a standard.
 */
export const DESIGN_HIERARCHY_STEP_BP_V1 = 12_000;
export const DESIGN_HIERARCHY_WEAK_STEP_BP_V1 = 10_500;

/**
 * `hierarchy-size-ratio` saturates at 100.00x. The port bounds a finding's
 * numbers to +/-1,000,000, and the grammar admits sizes from 10pm to 10000pm, so
 * a 1000x ratio is representable in the grammar but not in a finding. A
 * saturated value reads as "at least 100x", which is the same verdict as any
 * larger number; this is a stated property of the metric, not a repair of input.
 */
const DESIGN_MAX_RATIO_BP = 1_000_000;

function severityFor(value: number, pass: number, advisory: number): DesignFindingSeverityV1 {
  if (value >= pass) return 'pass';
  return value >= advisory ? 'advisory' : 'concern';
}

interface EdgeSample { readonly elementId: string; readonly value: number }

/**
 * Greedy single-link clustering along one axis. Values arrive sorted, and a
 * value joins the running cluster while it is within tolerance of the previous
 * value. Single-link (rather than clustering about a centroid) is the right
 * model for alignment: three frames each nudged 30pm from the last are all
 * "aligned to each other" the way a designer would see it.
 */
function clusterEdges(samples: readonly EdgeSample[]): readonly (readonly string[])[] {
  const sorted = [...samples].sort((a, b) => a.value - b.value || (a.elementId < b.elementId ? -1 : 1));
  const clusters: string[][] = [];
  let current: string[] = [];
  let previous = Number.NEGATIVE_INFINITY;
  for (const sample of sorted) {
    if (current.length > 0 && sample.value - previous > DESIGN_ALIGNMENT_TOLERANCE_PM_V1) {
      clusters.push(current);
      current = [];
    }
    current.push(sample.elementId);
    previous = sample.value;
  }
  if (current.length > 0) clusters.push(current);
  // A cluster is an alignment relationship only when two DIFFERENT elements are
  // in it. An element's own left and right edge landing in one cluster means the
  // element is narrow, not that it is aligned to anything.
  return clusters.filter((cluster) => new Set(cluster).size >= 2);
}

const layoutAlignment: DesignEvaluatorRegistrationV1 = {
  id: 'layout-alignment',
  metrics: ['edge-alignment-clusters', 'unaligned-element-count'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const placed = designPlacedElementsV1(input.spec);
    if (placed.length < 2) return Object.freeze([]);
    const horizontal: EdgeSample[] = [];
    const vertical: EdgeSample[] = [];
    for (const element of placed) {
      const { frame } = element;
      horizontal.push({ elementId: element.id, value: frame.x });
      horizontal.push({ elementId: element.id, value: frame.x + Math.round(frame.width / 2) });
      horizontal.push({ elementId: element.id, value: frame.x + frame.width });
      vertical.push({ elementId: element.id, value: frame.y });
      vertical.push({ elementId: element.id, value: frame.y + Math.round(frame.height / 2) });
      vertical.push({ elementId: element.id, value: frame.y + frame.height });
    }
    const clusters = [...clusterEdges(horizontal), ...clusterEdges(vertical)];
    const aligned = new Set<string>();
    for (const cluster of clusters) for (const id of cluster) aligned.add(id);
    const unaligned = placed.filter((element) => !aligned.has(element.id));
    const findings: DesignFindingV1[] = [
      createDesignFindingV1({
        evaluator: 'layout-alignment', metric: 'edge-alignment-clusters', elementId: null,
        // A composition with zero alignment relationships is not a style choice;
        // it is the absence of a decision. One is the floor, not a target.
        severity: clusters.length >= 1 ? 'pass' : 'advisory',
        observedBp: clusters.length, targetLoBp: 1, targetHiBp: null, unit: 'count',
      }),
      createDesignFindingV1({
        evaluator: 'layout-alignment', metric: 'unaligned-element-count', elementId: null,
        // Alignment is craft, not accessibility, so this never rises to blocker.
        // A quarter of the composition adrift is the point where a reviewer
        // stops calling it a deliberate break. Project convention.
        severity: unaligned.length === 0
          ? 'pass'
          : unaligned.length * 4 <= placed.length ? 'advisory' : 'concern',
        observedBp: unaligned.length, targetLoBp: null, targetHiBp: 0, unit: 'count',
      }),
    ];
    return Object.freeze(findings);
  },
};

const spacingRhythm: DesignEvaluatorRegistrationV1 = {
  id: 'spacing-rhythm',
  metrics: ['gap-variance'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const placed = [...designPlacedElementsV1(input.spec)]
      .sort((a, b) => a.frame.y - b.frame.y || (a.id < b.id ? -1 : 1));
    const gaps: number[] = [];
    for (let index = 1; index < placed.length; index += 1) {
      const previous = placed[index - 1]!.frame;
      const next = placed[index]!.frame;
      const gap = next.y - (previous.y + previous.height);
      // Overlapping frames are a stacking decision, not a rhythm; a negative gap
      // would drag the mean toward a number that describes neither.
      if (gap >= 0) gaps.push(gap);
    }
    // Rhythm needs at least two intervals to be a rhythm at all. One gap has no
    // variance, and reporting 0 would read as "perfectly even" — a fabrication.
    if (gaps.length < 2) return Object.freeze([]);
    const mean = gaps.reduce((total, gap) => total + gap, 0) / gaps.length;
    const deviation = gaps.reduce((total, gap) => total + Math.abs(gap - mean), 0) / gaps.length;
    const observed = Math.round(deviation);
    return Object.freeze([createDesignFindingV1({
      evaluator: 'spacing-rhythm', metric: 'gap-variance', elementId: null,
      // Mean absolute deviation of the vertical gaps, in permille of the canvas
      // edge. 20pm (0.2%) is two coordinate quanta — below it the gaps are the
      // same gap. 60pm is where a reader starts seeing the unevenness. Project
      // convention, anchored on the grammar's quantum.
      severity: observed <= 20 ? 'pass' : observed <= 60 ? 'advisory' : 'concern',
      observedBp: observed, targetLoBp: null, targetHiBp: 20, unit: 'permille',
    })]);
  },
};

function nearAny(value: number, targets: readonly number[]): boolean {
  return targets.some((target) => Math.abs(value - target) <= DESIGN_ALIGNMENT_TOLERANCE_PM_V1);
}

const gridConformance: DesignEvaluatorRegistrationV1 = {
  id: 'grid-conformance',
  metrics: ['grid-column-conformance', 'baseline-conformance'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const { grid } = input.spec;
    // No declared grid means nothing to conform to. Scoring a gridless layout
    // against an imagined grid would invent the standard it then measures.
    if (!grid) return Object.freeze([]);
    const findings: DesignFindingV1[] = [];
    const placed = designPlacedElementsV1(input.spec);
    const content = DESIGN_LAYOUT_UNITS_V2 - grid.marginPm * 2;
    const columnWidth = (content - grid.gutterPm * (grid.columns - 1)) / grid.columns;
    if (placed.length > 0 && columnWidth > 0) {
      const starts: number[] = [];
      const ends: number[] = [];
      for (let column = 0; column < grid.columns; column += 1) {
        const start = grid.marginPm + column * (columnWidth + grid.gutterPm);
        starts.push(start);
        ends.push(start + columnWidth);
      }
      let conforming = 0;
      for (const element of placed) {
        if (nearAny(element.frame.x, starts) && nearAny(element.frame.x + element.frame.width, ends)) conforming += 1;
      }
      const observed = Math.round((conforming / placed.length) * 10_000);
      findings.push(createDesignFindingV1({
        evaluator: 'grid-conformance', metric: 'grid-column-conformance', elementId: null,
        // A grid is a promise the layout makes to itself. Four fifths of the
        // elements on it is a grid with deliberate exceptions; half of them on it
        // is not a grid. Project convention.
        severity: severityFor(observed, 8_000, 5_000),
        observedBp: observed, targetLoBp: 8_000, targetHiBp: null, unit: 'bp-fraction',
      }));
    }
    const texts = designTextElementsV1(input.spec);
    if (grid.baselinePm !== null && texts.length > 0) {
      let onBaseline = 0;
      for (const element of texts) {
        const offset = element.frame.y % grid.baselinePm;
        const distance = Math.min(offset, grid.baselinePm - offset);
        if (distance <= DESIGN_ALIGNMENT_TOLERANCE_PM_V1) onBaseline += 1;
      }
      const observed = Math.round((onBaseline / texts.length) * 10_000);
      findings.push(createDesignFindingV1({
        evaluator: 'grid-conformance', metric: 'baseline-conformance', elementId: null,
        severity: severityFor(observed, 8_000, 5_000),
        observedBp: observed, targetLoBp: 8_000, targetHiBp: null, unit: 'bp-fraction',
      }));
    }
    return Object.freeze(findings);
  },
};

function frameInsetPm(frame: DesignFrameV2): number {
  return Math.min(
    frame.x,
    frame.y,
    DESIGN_LAYOUT_UNITS_V2 - (frame.x + frame.width),
    DESIGN_LAYOUT_UNITS_V2 - (frame.y + frame.height),
  );
}

const safeArea: DesignEvaluatorRegistrationV1 = {
  id: 'safe-area',
  metrics: ['safe-area-inset'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const texts = designTextElementsV1(input.spec);
    if (texts.length === 0) return Object.freeze([]);
    // The design's own declared margin is the honest safe area when it has one:
    // a layout that says "my margin is 8%" has told us where its edge is. Only a
    // gridless spec falls back to the inherited 5% convention.
    const target = input.spec.grid ? input.spec.grid.marginPm : DESIGN_DEFAULT_SAFE_AREA_PM_V1;
    const findings: DesignFindingV1[] = [];
    let worst = Number.POSITIVE_INFINITY;
    for (const element of texts) {
      const inset = frameInsetPm(element.frame);
      worst = Math.min(worst, inset);
      findings.push(createDesignFindingV1({
        evaluator: 'safe-area', metric: 'safe-area-inset', elementId: element.id,
        severity: safeAreaSeverity(inset, target),
        observedBp: inset, targetLoBp: target, targetHiBp: null, unit: 'permille',
      }));
    }
    findings.push(createDesignFindingV1({
      evaluator: 'safe-area', metric: 'safe-area-inset', elementId: null,
      severity: safeAreaSeverity(worst, target),
      observedBp: worst, targetLoBp: target, targetHiBp: null, unit: 'permille',
    }));
    return Object.freeze(findings);
  },
};

function safeAreaSeverity(inset: number, target: number): DesignFindingSeverityV1 {
  if (inset >= target) return 'pass';
  // Type touching the trim is the one layout defect that destroys the artifact
  // rather than weakening it: on anything printed the glyphs are simply cut off.
  // A declared margin of zero is a full-bleed decision, and a zero inset is then
  // exactly what was asked for.
  if (inset <= 0 && target > 0) return 'blocker';
  return 'concern';
}

const brandPalette: DesignEvaluatorRegistrationV1 = {
  id: 'brand-palette',
  metrics: ['palette-delta-e', 'off-palette-area'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const { kit } = input;
    // Without a kit there is no palette to conform to. DT4 wires the kit; until
    // then this evaluator is silent rather than inventing a house style.
    if (!kit || kit.colors.length === 0) return Object.freeze([]);
    // A malformed kit colour throws here rather than being skipped: the kit is a
    // local asset we own, and a conformance score computed against a silently
    // dropped brand colour is worse than no score at all.
    const kitColors = kit.colors.map((value) => parseDesignHexColorV1(value));
    const findings: DesignFindingV1[] = [];
    const offPalette = createDesignCoverageGridV1();
    let measured = 0;
    for (const element of input.spec.elements) {
      if (element.kind === 'treatment') continue;
      let worstDeltaBp = -1;
      for (const tokenId of designElementTokensV1(element)) {
        const color = resolveDesignTokenColorV1(input.spec, tokenId, kit);
        if (!color) continue;
        let nearest = Number.POSITIVE_INFINITY;
        for (const candidate of kitColors) {
          nearest = Math.min(nearest, deltaE2000Srgb8(color.r, color.g, color.b, candidate.r, candidate.g, candidate.b));
        }
        worstDeltaBp = Math.max(worstDeltaBp, Math.round(nearest * 100));
      }
      if (worstDeltaBp < 0) continue;
      measured += 1;
      if (worstDeltaBp > DESIGN_PALETTE_DRIFT_DELTA_E_BP_V1) markDesignCoverageV1(offPalette, element.frame);
      findings.push(createDesignFindingV1({
        evaluator: 'brand-palette', metric: 'palette-delta-e', elementId: element.id,
        severity: worstDeltaBp <= DESIGN_PALETTE_MATCH_DELTA_E_BP_V1
          ? 'pass'
          : worstDeltaBp <= DESIGN_PALETTE_DRIFT_DELTA_E_BP_V1 ? 'advisory' : 'concern',
        observedBp: Math.min(worstDeltaBp, DESIGN_MAX_RATIO_BP),
        targetLoBp: null, targetHiBp: DESIGN_PALETTE_MATCH_DELTA_E_BP_V1, unit: 'delta-e-bp',
      }));
    }
    if (measured === 0) return Object.freeze([]);
    // The background is not an element but it covers everything, so an
    // off-palette ground is the largest off-palette area a spec can have.
    if (input.spec.background.kind === 'color') {
      const color = resolveDesignTokenColorV1(input.spec, input.spec.background.token, kit);
      if (color) {
        let nearest = Number.POSITIVE_INFINITY;
        for (const candidate of kitColors) {
          nearest = Math.min(nearest, deltaE2000Srgb8(color.r, color.g, color.b, candidate.r, candidate.g, candidate.b));
        }
        if (Math.round(nearest * 100) > DESIGN_PALETTE_DRIFT_DELTA_E_BP_V1) {
          markDesignCoverageV1(offPalette, { x: 0, y: 0, width: DESIGN_LAYOUT_UNITS_V2, height: DESIGN_LAYOUT_UNITS_V2 });
        }
      }
    }
    const areaBp = designCoverageBpV1(offPalette);
    findings.push(createDesignFindingV1({
      evaluator: 'brand-palette', metric: 'off-palette-area', elementId: null,
      // A tenth of the canvas painted in a colour the brand does not own is the
      // point where the piece stops looking like the brand's. Project convention.
      severity: areaBp === 0 ? 'pass' : areaBp <= 1_000 ? 'advisory' : 'concern',
      observedBp: areaBp, targetLoBp: null, targetHiBp: 0, unit: 'bp-fraction',
    }));
    return Object.freeze(findings);
  },
};

/**
 * Does `later` read before `earlier` in a left-to-right, top-to-bottom scan? An
 * element reads earlier when it sits entirely above, or — when the two share a
 * band — entirely to the left. Anything else is genuinely ambiguous and is not
 * counted as an inversion, so the metric never manufactures a defect out of an
 * overlap.
 */
function readsBefore(later: DesignFrameV2, earlier: DesignFrameV2): boolean {
  if (later.y + later.height <= earlier.y) return true;
  const sharesBand = later.y < earlier.y + earlier.height && earlier.y < later.y + later.height;
  return sharesBand && later.x + later.width <= earlier.x;
}

const hierarchy: DesignEvaluatorRegistrationV1 = {
  id: 'hierarchy',
  metrics: ['hierarchy-size-ratio', 'reading-order-inversions'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const declared = input.spec.rationale.hierarchy;
    // The ladder is the author's own claim about what leads. With fewer than two
    // rungs there is no claim to check.
    if (declared.length < 2) return Object.freeze([]);
    const byId = new Map<string, DesignTextElementV2>();
    for (const element of designTextElementsV1(input.spec)) byId.set(element.id, element);
    const findings: DesignFindingV1[] = [];
    for (let index = 1; index < declared.length; index += 1) {
      const above = byId.get(declared[index - 1]!);
      const below = byId.get(declared[index]!);
      if (!above || !below) continue;
      const aboveSize = designTextSizeV1(input.spec, above);
      const belowSize = designTextSizeV1(input.spec, below);
      if (!aboveSize || !belowSize || belowSize.sizePm <= 0) continue;
      const ratio = Math.min(
        DESIGN_MAX_RATIO_BP,
        Math.round((aboveSize.sizePm / belowSize.sizePm) * 10_000),
      );
      findings.push(createDesignFindingV1({
        evaluator: 'hierarchy', metric: 'hierarchy-size-ratio', elementId: below.id,
        severity: severityFor(ratio, DESIGN_HIERARCHY_STEP_BP_V1, DESIGN_HIERARCHY_WEAK_STEP_BP_V1),
        observedBp: ratio, targetLoBp: DESIGN_HIERARCHY_STEP_BP_V1, targetHiBp: null, unit: 'bp-ratio',
      }));
    }
    let inversions = 0;
    for (let first = 0; first < declared.length; first += 1) {
      const earlier = byId.get(declared[first]!);
      if (!earlier) continue;
      for (let second = first + 1; second < declared.length; second += 1) {
        const later = byId.get(declared[second]!);
        if (later && readsBefore(later.frame, earlier.frame)) inversions += 1;
      }
    }
    findings.push(createDesignFindingV1({
      evaluator: 'hierarchy', metric: 'reading-order-inversions', elementId: null,
      // One inversion is a pull quote; two is a hierarchy the page does not obey.
      severity: inversions === 0 ? 'pass' : inversions === 1 ? 'advisory' : 'concern',
      observedBp: inversions, targetLoBp: null, targetHiBp: 0, unit: 'count',
    }));
    return Object.freeze(findings);
  },
};

export const DESIGN_LAYOUT_EVALUATORS_V1: readonly DesignEvaluatorRegistrationV1[] = Object.freeze([
  layoutAlignment, spacingRhythm, gridConformance, safeArea, brandPalette, hierarchy,
]);
