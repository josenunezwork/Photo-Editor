/**
 * The DT3 evaluator registry and its report surface.
 *
 * `DESIGN_EVALUATORS_V1` lives here rather than in `evaluatorPort.ts` on
 * purpose. The port is the contract every lane codes against; the registry is a
 * list of implementations that import that contract. Keeping the array in the
 * port would make the two modules a value cycle, and a value cycle whose loser
 * is a top-level `Object.freeze([...])` does not fail loudly — it produces an
 * `undefined` registry at run time while every test that imports the modules in
 * the other order stays green.
 *
 * The text form matters as much as the numbers. A DT2 critique round is supposed
 * to read the **findings first and the render second** (north star principle 10:
 * reconcile numbers with pixels), so `describeDesignFindingsV1` is the channel
 * that carries the measurement into a prompt with its unit attached to every
 * value. Nothing here parses provider input or lets one back in.
 */
import {
  DESIGN_EVALUATOR_IDS_V1, DESIGN_METRIC_UNIT_LEGEND_V1, createDesignEvaluatorRegistryV1,
  type DesignEvaluatorIdV1, type DesignEvaluatorInputV1, type DesignEvaluatorRegistrationV1,
  type DesignEvaluatorRegistryV1, type DesignFindingSeverityV1, type DesignFindingV1,
} from './evaluatorPort';
import { assertDesignRenderSampleV1 } from './designRenderSampling';
import { DESIGN_PIXEL_EVALUATORS_V1 } from './designPixelEvaluators';
import { DESIGN_LAYOUT_EVALUATORS_V1 } from './designLayoutEvaluators';

export const DESIGN_EVALUATION_V1 = 'design-evaluation-v1' as const;

/**
 * The ten implemented evaluators. `typography` and `copy-fit` are absent and
 * stay in `DESIGN_EVALUATOR_PENDING_REASONS_V1`: both need measured line boxes
 * and an overflow state from the DT1 renderer, and synthesising them from
 * `maxLines` and a character count would put back exactly the confident fiction
 * DT3 exists to remove.
 */
export const DESIGN_EVALUATORS_V1: readonly DesignEvaluatorRegistrationV1[] = Object.freeze([
  ...DESIGN_PIXEL_EVALUATORS_V1,
  ...DESIGN_LAYOUT_EVALUATORS_V1,
]);

export function createDesignEvaluationRegistryV1(): DesignEvaluatorRegistryV1 {
  return createDesignEvaluatorRegistryV1(DESIGN_EVALUATORS_V1);
}

export interface DesignEvaluationSummaryV1 {
  readonly findingCount: number;
  readonly passCount: number;
  readonly advisoryCount: number;
  readonly concernCount: number;
  readonly blockerCount: number;
  readonly worstSeverity: DesignFindingSeverityV1;
  /** Evaluators that produced at least one finding, in canonical id order. */
  readonly measured: readonly DesignEvaluatorIdV1[];
  /** Registered evaluators that measured nothing on this candidate. */
  readonly silent: readonly DesignEvaluatorIdV1[];
}

export interface DesignEvaluationReportV1 {
  readonly version: typeof DESIGN_EVALUATION_V1;
  readonly findings: readonly DesignFindingV1[];
  readonly summary: DesignEvaluationSummaryV1;
}

function rank(severity: DesignFindingSeverityV1): number {
  return severity === 'pass' ? 0 : severity === 'advisory' ? 1 : severity === 'concern' ? 2 : 3;
}

/**
 * `measured` and `silent` are reported separately because "this evaluator found
 * nothing wrong" and "this evaluator had nothing to look at" are different
 * facts, and collapsing them is how a QA panel ends up showing five green ticks
 * for a candidate nobody measured.
 */
export function summariseDesignFindingsV1(
  findings: readonly DesignFindingV1[],
  registered: readonly DesignEvaluatorIdV1[],
): DesignEvaluationSummaryV1 {
  let passCount = 0; let advisoryCount = 0; let concernCount = 0; let blockerCount = 0;
  let worst: DesignFindingSeverityV1 = 'pass';
  const seen = new Set<DesignEvaluatorIdV1>();
  for (const finding of findings) {
    seen.add(finding.evaluator);
    if (finding.severity === 'pass') passCount += 1;
    else if (finding.severity === 'advisory') advisoryCount += 1;
    else if (finding.severity === 'concern') concernCount += 1;
    else blockerCount += 1;
    if (rank(finding.severity) > rank(worst)) worst = finding.severity;
  }
  const order = (id: DesignEvaluatorIdV1) => DESIGN_EVALUATOR_IDS_V1.indexOf(id);
  return Object.freeze({
    findingCount: findings.length,
    passCount, advisoryCount, concernCount, blockerCount,
    worstSeverity: worst,
    measured: Object.freeze(registered.filter((id) => seen.has(id)).sort((a, b) => order(a) - order(b))),
    silent: Object.freeze(registered.filter((id) => !seen.has(id)).sort((a, b) => order(a) - order(b))),
  });
}

/**
 * Run every registered evaluator over one candidate.
 *
 * The render sample is validated up front so an inconsistent buffer is refused
 * once, at the door, rather than throwing from whichever evaluator happens to
 * touch pixels first. Refusal is whole: nothing is trimmed to fit.
 */
export function evaluateDesignCandidateV1(input: DesignEvaluatorInputV1): DesignEvaluationReportV1 {
  assertDesignRenderSampleV1(input.render);
  const registry = createDesignEvaluationRegistryV1();
  const findings = registry.run(input);
  return Object.freeze({
    version: DESIGN_EVALUATION_V1,
    findings,
    summary: summariseDesignFindingsV1(findings, registry.registered),
  });
}

/**
 * Metrics whose METHOD needs stating alongside the number, because the number
 * alone would be read as stronger evidence than it is. A reader who sees
 * "text-over-subject-area 10000" will assume a segmentation model found a
 * subject; it did not. A caveat that lives only in a source comment protects the
 * next maintainer and nobody else — this is the one that rides with the value
 * into a critique prompt.
 */
export const DESIGN_METRIC_CAVEATS_V1: Readonly<Partial<Record<DesignFindingV1['metric'], string>>> = Object.freeze({
  'text-over-subject-area': 'proxy: frame overlap weighted by edge density and luminance spread, NOT segmentation',
  'apca-lightness-contrast': 'APCA is a WCAG 3 draft criterion; advisory only, never a blocker',
  'colour-vision-delta': 'worst of three simulated dichromacies; a simulation of a percept, not a measurement of one',
  'small-size-stroke-survival': 'contrast retained after 4x and 8x box downsampling of the rendered frame',
});

/**
 * The deterministic text form. Every value carries its unit legend inline, so a
 * line stays self-describing when it is quoted into a prompt out of context —
 * the same discipline `describeReferenceFactsV1` uses, and the fix for the
 * bare-bp defect the Sighted Agent audit found in Agent Run's observations.
 */
export function describeDesignFindingsV1(findings: readonly DesignFindingV1[]): readonly string[] {
  return Object.freeze(findings.map((finding) => {
    const target = finding.targetLoBp !== null
      ? ` target>=${finding.targetLoBp}`
      : finding.targetHiBp !== null ? ` target<=${finding.targetHiBp}` : '';
    const caveat = DESIGN_METRIC_CAVEATS_V1[finding.metric];
    return `${finding.evaluator}/${finding.metric} ${finding.elementId ?? 'composition'}`
      + ` ${finding.severity} observed=${finding.observedBp}${target}`
      + ` [${DESIGN_METRIC_UNIT_LEGEND_V1[finding.unit]}]`
      + (caveat ? ` (${caveat})` : '');
  }));
}
