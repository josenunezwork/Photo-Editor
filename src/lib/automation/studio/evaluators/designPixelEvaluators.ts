/**
 * The pixel half of the DT3 evaluators: contrast, colour vision, legibility at
 * size, and text-over-subject conflict.
 *
 * All four share one move. For each text element they take the frame's actual
 * rendered pixels and split them into an ink class and a ground class with
 * Otsu's method — **they never trust the specification's declared colour token.**
 * That is the whole point. A declared token says "ink on surface" and reads 12:1;
 * the render says the headline is sitting on the bright half of a photograph and
 * reads 1.8:1. The second number is the one a designer needs, and it is the only
 * one that survives a gradient, a treatment, an image, or a blend mode.
 *
 * The cost is that each evaluator re-splits the same regions. That is deliberate:
 * the port's contract is a pure function per evaluator, and a shared memo would
 * be state that outlives a call and could serve one candidate's numbers for
 * another's pixels.
 */
import { deltaE2000Srgb8 } from '../../agent/agentColorDifference';
import type { DesignFrameV2, DesignTextElementV2 } from '../grammar/designSpecV2';
import {
  createDesignFindingV1, type DesignEvaluatorInputV1, type DesignEvaluatorRegistrationV1,
  type DesignFindingSeverityV1, type DesignFindingV1, type DesignRenderSampleV1,
} from './evaluatorPort';
import {
  DESIGN_COLOR_VISION_DEFICIENCIES_V1, designApcaLightnessContrastV1, designWcagContrastRatioV1,
  simulateDesignColorVisionV1,
} from './designColorMetrics';
import {
  assertDesignRenderSampleV1, boxDownsampleDesignRegionV1, createDesignCoverageGridV1,
  designCoverageBpV1, designFramePixelRectV1, designRegionEdgeDensityBpV1,
  designRegionLuminanceSpreadBpV1, extractDesignRegionV1, markDesignCoverageV1,
  splitDesignRegionByOtsuV1, type DesignRegionSplitV1,
} from './designRenderSampling';
import {
  designExactUnionAreaV1, designFrameIntersectionV1, designImageElementsV1, designTextElementsV1,
  designTextIsLargeScaleV1, designTextSizeV1,
} from './designSpecGeometry';

/**
 * WCAG 2.2 SC 1.4.3 (Contrast Minimum): 4.5:1 for body text, 3:1 for large-scale
 * text. Expressed in contrast-ratio-bp (ratio x 100) because the port's findings
 * carry integers.
 */
export const DESIGN_WCAG_BODY_CONTRAST_BP_V1 = 450;
export const DESIGN_WCAG_LARGE_CONTRAST_BP_V1 = 300;
/**
 * WCAG 2.2 SC 1.4.11 (Non-text Contrast) sets 3:1 as the floor for anything that
 * has to be *seen* at all, text or not. Below it a text element has failed every
 * contrast criterion in the specification, so that is where blocker starts.
 */
export const DESIGN_WCAG_VISIBILITY_FLOOR_BP_V1 = 300;

/**
 * APCA readability criteria (Somers, WCAG 3 draft): Lc 60 is the working level
 * for body copy, Lc 45 for large headline text. These are DRAFT criteria, so an
 * APCA shortfall is capped at `advisory` and can never be the thing that fails a
 * candidate — WCAG 2.2 is the ratified standard and owns the harder severities.
 */
export const DESIGN_APCA_BODY_LC_BP_V1 = 6_000;
export const DESIGN_APCA_LARGE_LC_BP_V1 = 4_500;

/**
 * Colour-vision separation floor in ΔE00 x 100. ΔE00 5 is "clearly perceptible";
 * below it two colours read as the same colour to the affected reader, which is
 * precisely what WCAG 2.2 SC 1.4.1 (Use of Color) tells a designer not to rely
 * on. ΔE00 10 is comfortable separation. The band is a design convention built
 * on a perceptual constant.
 */
export const DESIGN_COLOR_VISION_PASS_BP_V1 = 1_000;
export const DESIGN_COLOR_VISION_WEAK_BP_V1 = 500;

/**
 * Stroke survival band, in bp of the contrast retained after downsampling.
 * **Project convention**: no standard defines thumbnail legibility. 70% retained
 * is a design that still reads in a feed; below 40% the type has dissolved into
 * its background.
 */
export const DESIGN_STROKE_SURVIVAL_PASS_BP_V1 = 7_000;
export const DESIGN_STROKE_SURVIVAL_WEAK_BP_V1 = 4_000;

/**
 * Busyness thresholds for the image-conflict proxy, measured after a 4x box
 * downsample so a glyph's own edges are largely averaged away. **Project
 * convention**, chosen so a flat or gently graded backdrop sits below both and a
 * photograph with structure sits above at least one.
 */
export const DESIGN_BUSY_EDGE_DENSITY_BP_V1 = 300;
export const DESIGN_BUSY_LUMINANCE_SPREAD_BP_V1 = 1_500;

interface MeasuredText {
  readonly element: DesignTextElementV2;
  readonly split: DesignRegionSplitV1;
  readonly large: boolean;
}

/**
 * Split every text element's rendered frame. An element is skipped — not
 * defaulted — when its frame rounds away to nothing in this sample, or when the
 * region is flat enough that Otsu cannot separate two classes. A flat region
 * means either an empty text box or type the same colour as its ground, and
 * guessing which one it is would be exactly the kind of confident fiction this
 * lane replaces.
 */
function measureTextElements(input: DesignEvaluatorInputV1): readonly MeasuredText[] {
  const render: DesignRenderSampleV1 = input.render;
  const measured: MeasuredText[] = [];
  for (const element of designTextElementsV1(input.spec)) {
    const rect = designFramePixelRectV1(element.frame, render.width, render.height);
    if (!rect) continue;
    const region = extractDesignRegionV1(render, rect);
    if (!region) continue;
    const split = splitDesignRegionByOtsuV1(region);
    if (!split) continue;
    const size = designTextSizeV1(input.spec, element);
    // An unresolvable size is held to the stricter body threshold. Guessing
    // "large" would hand a failing element the easier 3:1 bar on no evidence.
    measured.push(Object.freeze({
      element, split, large: size ? designTextIsLargeScaleV1(size) : false,
    }));
  }
  return Object.freeze(measured);
}

function wcagSeverity(observedBp: number, targetBp: number): DesignFindingSeverityV1 {
  if (observedBp >= targetBp) return 'pass';
  return observedBp >= DESIGN_WCAG_VISIBILITY_FLOOR_BP_V1 ? 'concern' : 'blocker';
}

const contrast: DesignEvaluatorRegistrationV1 = {
  id: 'contrast',
  metrics: ['wcag-contrast-ratio', 'apca-lightness-contrast', 'min-text-contrast'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const measured = measureTextElements(input);
    if (measured.length === 0) return Object.freeze([]);
    const findings: DesignFindingV1[] = [];
    // The composition-wide finding reports ONE element's numbers, not a mix.
    // Tracking the minimum observed ratio and the strictest target separately
    // lets them come from different elements, which produces a finding marked
    // `pass` whose own target window shows a shortfall — a number that
    // contradicts its own verdict. The element with the smallest margin against
    // its OWN target is the honest subject, so it is carried whole.
    let worst: Readonly<{ id: string; ratioBp: number; target: number; severity: DesignFindingSeverityV1; margin: number }> | null = null;
    for (const item of measured) {
      const target = item.large ? DESIGN_WCAG_LARGE_CONTRAST_BP_V1 : DESIGN_WCAG_BODY_CONTRAST_BP_V1;
      const ratioBp = Math.round(designWcagContrastRatioV1(item.split.ink, item.split.ground) * 100);
      const severity = wcagSeverity(ratioBp, target);
      const margin = ratioBp - target;
      // Severity outranks margin: a blocker with a small shortfall is worse
      // news than an advisory with a large one.
      if (worst === null
        || rankSeverity(severity) > rankSeverity(worst.severity)
        || (rankSeverity(severity) === rankSeverity(worst.severity) && margin < worst.margin)) {
        worst = { id: item.element.id, ratioBp, target, severity, margin };
      }
      findings.push(createDesignFindingV1({
        evaluator: 'contrast', metric: 'wcag-contrast-ratio', elementId: item.element.id,
        severity, observedBp: ratioBp, targetLoBp: target, targetHiBp: null, unit: 'contrast-ratio-bp',
      }));
      const apcaTarget = item.large ? DESIGN_APCA_LARGE_LC_BP_V1 : DESIGN_APCA_BODY_LC_BP_V1;
      // Magnitude only: polarity is a design choice, and APCA reports it in the
      // sign. What the finding grades is how much lightness contrast exists.
      const lcBp = Math.round(Math.abs(designApcaLightnessContrastV1(item.split.ink, item.split.ground)) * 100);
      findings.push(createDesignFindingV1({
        evaluator: 'contrast', metric: 'apca-lightness-contrast', elementId: item.element.id,
        severity: lcBp >= apcaTarget ? 'pass' : 'advisory',
        observedBp: lcBp, targetLoBp: apcaTarget, targetHiBp: null, unit: 'apca-lc-bp',
      }));
    }
    // The weakest element, reported whole: its ratio against the target IT was
    // held to, grounded on its own id so a reader can go and look at it. A
    // poster of nothing but large type is therefore never judged against a
    // body-copy threshold it never had to meet, and the observed number and the
    // window always describe the same piece of text.
    if (worst) {
      findings.push(createDesignFindingV1({
        evaluator: 'contrast', metric: 'min-text-contrast', elementId: worst.id,
        severity: worst.severity, observedBp: worst.ratioBp,
        targetLoBp: worst.target, targetHiBp: null, unit: 'contrast-ratio-bp',
      }));
    }
    return Object.freeze(findings);
  },
};

function rankSeverity(severity: DesignFindingSeverityV1): number {
  return severity === 'pass' ? 0 : severity === 'advisory' ? 1 : severity === 'concern' ? 2 : 3;
}

const colourVision: DesignEvaluatorRegistrationV1 = {
  id: 'colour-vision',
  metrics: ['colour-vision-delta'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const findings: DesignFindingV1[] = [];
    for (const item of measureTextElements(input)) {
      let worst = Number.POSITIVE_INFINITY;
      for (const deficiency of DESIGN_COLOR_VISION_DEFICIENCIES_V1) {
        const ink = simulateDesignColorVisionV1(item.split.ink, deficiency);
        const ground = simulateDesignColorVisionV1(item.split.ground, deficiency);
        worst = Math.min(worst, deltaE2000Srgb8(ink.r, ink.g, ink.b, ground.r, ground.g, ground.b));
      }
      const observedBp = Math.round(worst * 100);
      // The finding addresses an element, not a deficiency type, so the three
      // simulations collapse to their worst case. A per-type breakdown needs a
      // finding-shape change and is a recorded DT3 follow-up.
      findings.push(createDesignFindingV1({
        evaluator: 'colour-vision', metric: 'colour-vision-delta', elementId: item.element.id,
        severity: observedBp >= DESIGN_COLOR_VISION_PASS_BP_V1
          ? 'pass'
          : observedBp >= DESIGN_COLOR_VISION_WEAK_BP_V1 ? 'advisory' : 'concern',
        observedBp, targetLoBp: DESIGN_COLOR_VISION_PASS_BP_V1, targetHiBp: null, unit: 'delta-e-bp',
      }));
    }
    return Object.freeze(findings);
  },
};

/** The two thumbnail scales the legibility ladder measures: 25% and 12.5%. */
const DESIGN_LEGIBILITY_FACTORS_V1 = Object.freeze([4, 8]);

const smallSizeLegibility: DesignEvaluatorRegistrationV1 = {
  id: 'small-size-legibility',
  metrics: ['small-size-stroke-survival'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const findings: DesignFindingV1[] = [];
    for (const element of designTextElementsV1(input.spec)) {
      const rect = designFramePixelRectV1(element.frame, input.render.width, input.render.height);
      if (!rect) continue;
      const region = extractDesignRegionV1(input.render, rect);
      if (!region) continue;
      const full = splitDesignRegionByOtsuV1(region);
      if (!full) continue;
      const fullRatio = designWcagContrastRatioV1(full.ink, full.ground);
      // Contrast "amount" is measured above the ratio's floor of 1.0, so a frame
      // with nothing to lose is skipped rather than dividing by zero and
      // reporting a confident number about invisible type.
      if (fullRatio - 1 < 0.01) continue;
      let survival = Number.POSITIVE_INFINITY;
      for (const factor of DESIGN_LEGIBILITY_FACTORS_V1) {
        const smaller = boxDownsampleDesignRegionV1(region, factor);
        // The frame is smaller than one thumbnail block: this scale has nothing
        // to say, which is different from having something bad to say.
        if (!smaller) continue;
        const split = splitDesignRegionByOtsuV1(smaller);
        // A shrunken region that no longer splits has lost ALL of its contrast —
        // the strokes averaged into the ground, which is the worst outcome this
        // evaluator exists to catch. That is a measured zero, not a skip; an
        // earlier draft skipped it and silently exonerated the very type that
        // disappears at thumbnail size.
        const ratio = split ? designWcagContrastRatioV1(split.ink, split.ground) : 1;
        survival = Math.min(survival, (ratio - 1) / (fullRatio - 1));
      }
      // No factor produced a measurement: the frame is smaller than a thumbnail
      // sample, so there is nothing honest to say about it.
      if (!Number.isFinite(survival)) continue;
      const observedBp = Math.max(0, Math.min(10_000, Math.round(survival * 10_000)));
      findings.push(createDesignFindingV1({
        evaluator: 'small-size-legibility', metric: 'small-size-stroke-survival',
        elementId: element.id,
        severity: observedBp >= DESIGN_STROKE_SURVIVAL_PASS_BP_V1
          ? 'pass'
          : observedBp >= DESIGN_STROKE_SURVIVAL_WEAK_BP_V1 ? 'advisory' : 'concern',
        observedBp, targetLoBp: DESIGN_STROKE_SURVIVAL_PASS_BP_V1, targetHiBp: null, unit: 'bp-fraction',
      }));
    }
    return Object.freeze(findings);
  },
};

/**
 * Is the region behind this text busy enough that type over it is a problem?
 *
 * **This is a proxy, and it is not segmentation.** It measures edge density and
 * luminance spread over the image element's frame after a 4x box downsample,
 * which separates a calm sky from a face or a crowd but cannot tell you *what*
 * the subject is or where its boundary runs. The repo ships a real segmentation
 * model (`src/lib/automation/spatial/localSegmentation.ts`); it is human-review
 * gated and heavy, and putting a review gate inside a pure evaluator would be a
 * worse mistake than an honest proxy. Recorded as a DT3 follow-up.
 *
 * The downsample is what keeps the proxy from measuring the text's own strokes:
 * glyph edges average away at 4x far faster than photographic structure does.
 * It is still an over-report when type covers most of the image frame, which is
 * why this evaluator's severities stop at `concern`.
 */
function regionIsBusy(input: DesignEvaluatorInputV1, frame: DesignTextElementV2['frame']): boolean {
  const rect = designFramePixelRectV1(frame, input.render.width, input.render.height);
  if (!rect) return false;
  const region = extractDesignRegionV1(input.render, rect);
  if (!region) return false;
  const reduced = boxDownsampleDesignRegionV1(region, 4) ?? region;
  const edges = designRegionEdgeDensityBpV1(reduced);
  const spread = designRegionLuminanceSpreadBpV1(reduced);
  return (edges !== null && edges >= DESIGN_BUSY_EDGE_DENSITY_BP_V1)
    || (spread !== null && spread >= DESIGN_BUSY_LUMINANCE_SPREAD_BP_V1);
}

const imageSubjectConflict: DesignEvaluatorRegistrationV1 = {
  id: 'image-subject-conflict',
  metrics: ['text-over-subject-area'],
  evaluate(input: DesignEvaluatorInputV1): readonly DesignFindingV1[] {
    assertDesignRenderSampleV1(input.render);
    const images = designImageElementsV1(input.spec);
    // No imagery means no conflict to measure. Reporting a zero would say "we
    // checked the photograph" about a spec that has none.
    if (images.length === 0) return Object.freeze([]);
    const findings: DesignFindingV1[] = [];
    for (const element of designTextElementsV1(input.spec)) {
      const frameArea = element.frame.width * element.frame.height;
      if (frameArea === 0) continue;
      const overlaps: DesignFrameV2[] = [];
      let busy = false;
      for (const image of images) {
        const intersection = designFrameIntersectionV1(element.frame, image.frame);
        if (!intersection) continue;
        overlaps.push(intersection);
        if (!busy && regionIsBusy(input, image.frame)) busy = true;
      }
      // Exact area, not grid cells. A sliver of overlap narrower than one 1%
      // cell used to round to zero and be reported as `pass` — a pass that
      // means "we did not look", which is precisely the failure this whole
      // evaluator set exists to delete.
      const overlapArea = designExactUnionAreaV1(overlaps);
      const observedBp = Math.round((overlapArea / frameArea) * 10_000);
      // Severity keys off whether overlap EXISTS, not off the rounded number.
      // A real sliver can still round to 0 bp; it is reported as 0 bp and as an
      // advisory, which says "there is overlap and it is very small" rather
      // than the false "there is none".
      findings.push(createDesignFindingV1({
        evaluator: 'image-subject-conflict', metric: 'text-over-subject-area',
        elementId: element.id,
        severity: overlapArea === 0 ? 'pass' : busy ? 'concern' : 'advisory',
        observedBp, targetLoBp: null, targetHiBp: 0, unit: 'bp-fraction',
      }));
    }
    return Object.freeze(findings);
  },
};

export const DESIGN_PIXEL_EVALUATORS_V1: readonly DesignEvaluatorRegistrationV1[] = Object.freeze([
  contrast, colourVision, smallSizeLegibility, imageSubjectConflict,
]);
