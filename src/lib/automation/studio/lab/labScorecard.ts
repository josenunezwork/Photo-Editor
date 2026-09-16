/**
 * The design-eval scorecard (DT8).
 *
 * Runs the corpus through DT1's compiler, the lab's rasterizer and DT3's
 * evaluators, and reduces the result to a flat list of integer metrics a
 * baseline file can be compared against exactly.
 *
 * ## The three things this module refuses to do
 *
 * 1. **Collapse "measured" into "passed".** A per-evaluator pass rate is
 *    computed over the candidates that evaluator actually measured, and the
 *    silent count rides beside it. "Ten evaluators, all green" over a corpus
 *    nobody measured is the exact failure mode the DT3 lane was created to
 *    delete, and it would be trivial to reintroduce here.
 * 2. **Merge the lab's refusals into DT1's.** A compile refusal is a fact about
 *    the shipped compiler and belongs in the scorecard. A refusal from the lab's
 *    own rasterizer is a fact about the lab, and folding the two together would
 *    let a broken rasterizer read as a stricter compiler.
 * 3. **Maximise adherence.** A candidate that satisfies every metric by setting
 *    black type on white with nothing else is not good design. Adherence and
 *    distinctness are reported side by side, a structurally-degenerate share is
 *    counted, and `assessDesignLabRunV1` fails a run whose distinctness collapses
 *    *whatever* its adherence. This is the reward-hacking direction the metrics
 *    cannot see about themselves.
 *
 * Deterministic: no clock, no randomness, no network, no filesystem. Running the
 * same corpus twice produces byte-identical metrics, and `labScorecard.test.ts`
 * asserts exactly that rather than trusting the claim.
 */
import { sha256Text, type Sha256Hex } from '@/lib/automation/core/digest';
import {
  DESIGN_EVALUATOR_IDS_V1, DESIGN_EVALUATOR_PENDING_REASONS_V1,
  type DesignEvaluatorIdV1, type DesignFindingV1, type DesignRenderSampleV1,
} from '@/lib/automation/studio/evaluators/evaluatorPort';
import { DESIGN_METRIC_CAVEATS_V1, evaluateDesignCandidateV1 } from '@/lib/automation/studio/evaluators/designEvaluation';
import { createDesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import {
  parseDesignCandidateSpecV2, type DesignCandidateSpecV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import {
  compileDesignCandidateV2,
  type DesignCompileRefusalCodeV2,
  type DesignMaterializationPlanV2,
} from '@/lib/automation/studio/candidates/v2/compilerV2';
import { assessDesignSetDistinctnessV2 } from '@/lib/automation/studio/candidates/v2/distinctnessV2';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';
import { labCorpusSourceV1, type LabCandidateProvenanceV1, type LabCandidateSourceV1 } from './labCouncilSeam';
import {
  designLabCasesV1, LAB_DELIVERABLE_RULES_V1,
  type LabAwkwardnessIdV1, type LabBoardV1, type LabCaseV1, type LabDeliverableClassV1,
} from './labCorpus';
import { rasterizeDesignPlanV1, type LabRenderRefusalCodeV1, type LabTextRenderV1 } from './labRaster';

export const DESIGN_LAB_SCORECARD_V1 = 'design-lab-scorecard-v1' as const;

/**
 * The absolute floors. A run below one of these is a failed run even against an
 * empty baseline, because a corpus that has stopped producing distinct or
 * non-degenerate work is not a corpus whose adherence number means anything.
 */
export const LAB_QUALITY_FLOORS_V1 = Object.freeze({
  /** Pairwise-distinct rate across every board, in basis points. */
  distinctPairRateBp: 4_000,
  /** Share of scored candidates that are structurally degenerate. */
  maxDegenerateShareBp: 2_000,
  /**
   * Share of ORDINARY scored candidates failing their own class.
   *
   * Ordinary, not all: the corpus deliberately contains a brief whose required
   * copy cannot fit and a reference set that contradicts itself, and those cases
   * are supposed to fail. A floor over the whole corpus would either be so loose
   * it never fires or would make the awkward cases — the most valuable part of
   * the set — the first thing anyone deleted to get a green build.
   */
  maxOrdinaryDeliverableFailureShareBp: 2_500,
});

/** Chroma below this (0..255) is achromatic: grey, black or white, not a hue. */
const ACHROMATIC_CHROMA = 24;

export type LabCaseOutcomeV1 =
  | Readonly<{ readonly status: 'scored' }>
  | Readonly<{ readonly status: 'unparsed' }>
  | Readonly<{ readonly status: 'compile-refused'; readonly code: DesignCompileRefusalCodeV2; readonly elementId: string | null }>
  | Readonly<{ readonly status: 'render-refused'; readonly code: LabRenderRefusalCodeV1; readonly elementId: string | null; readonly detail: string }>;

export interface LabCaseResultV1 {
  readonly caseId: string;
  readonly boardId: string;
  readonly deliverable: LabDeliverableClassV1;
  /** Deliberate difficulties this case's board carries; empty means ordinary. */
  readonly awkwardness: readonly LabAwkwardnessIdV1[];
  readonly outcome: LabCaseOutcomeV1;
  /** Present only for a scored case. */
  readonly spec: DesignCandidateSpecV2 | null;
  readonly plan: DesignMaterializationPlanV2 | null;
  readonly findings: readonly DesignFindingV1[];
  readonly measured: readonly DesignEvaluatorIdV1[];
  readonly silent: readonly DesignEvaluatorIdV1[];
  readonly textRenders: readonly LabTextRenderV1[];
  readonly degenerate: boolean;
  /** The deliverable-class rules this candidate broke; empty means it holds. */
  readonly deliverableFailures: readonly string[];
  readonly carriesTreatment: boolean;
  /**
   * Text runs in this candidate whose font stack the lab could not classify and
   * measured against its default metric class. Carried per candidate rather than
   * summed silently, because it is the honest size of the "measured against an
   * assumed face" caveat on every typographic number this case contributed.
   */
  readonly inferredFontRuns: number;
  /** The rendered sample, kept only when the caller asked for it. */
  readonly sample: DesignRenderSampleV1 | null;
}

export interface LabEvaluatorStatV1 {
  readonly evaluator: DesignEvaluatorIdV1;
  /**
   * True when this evaluator has no implementation at all.
   *
   * Distinct from "measured nothing", and printed differently. An unimplemented
   * evaluator showing a blank row next to ten green ones is how a reader
   * concludes the corpus was checked for something nobody has written yet.
   */
  readonly pending: boolean;
  /** Scored candidates this evaluator produced at least one finding for. */
  readonly measuredCandidates: number;
  /** Scored candidates it looked at and had nothing to say about. */
  readonly silentCandidates: number;
  readonly findingCount: number;
  readonly passCount: number;
  readonly advisoryCount: number;
  readonly concernCount: number;
  readonly blockerCount: number;
  /** Pass findings over this evaluator's OWN findings; null when it measured nothing. */
  readonly passRateBp: number | null;
  /**
   * The metric ids this evaluator actually emitted on this run, in canonical
   * order.
   *
   * Collected from the findings rather than from the registry's declared
   * `metricsFor`, because the declaration says what an evaluator *may* emit and
   * this scorecard is reporting what it *did*. The difference matters for the
   * caveat block below: printing the method note for a metric nobody produced
   * would describe a measurement this run never made.
   */
  readonly metrics: readonly DesignFindingV1['metric'][];
}

export interface LabMetricV1 {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly better: 'higher' | 'lower';
  /** Movement within this many units of the baseline is noise, not a regression. */
  readonly tolerance: number;
}

export interface LabScorecardV1 {
  readonly version: typeof DESIGN_LAB_SCORECARD_V1;
  readonly corpusDigest: Sha256Hex;
  readonly sourceId: string;
  /** How these candidates were produced. Printed; never inferred from the numbers. */
  readonly provenance: LabCandidateProvenanceV1;
  readonly caseCount: number;
  readonly boardCount: number;
  readonly scoredCount: number;
  readonly unparsedCount: number;
  readonly compileRefusedCount: number;
  readonly renderRefusedCount: number;
  readonly compileRefusalCodes: readonly (readonly [DesignCompileRefusalCodeV2, number])[];
  readonly renderRefusalCodes: readonly (readonly [LabRenderRefusalCodeV1, number])[];
  readonly evaluatorStats: readonly LabEvaluatorStatV1[];
  readonly findingCount: number;
  readonly passCount: number;
  readonly advisoryCount: number;
  readonly concernCount: number;
  readonly blockerCount: number;
  readonly boardsAssessed: number;
  readonly distinctPairs: number;
  readonly totalPairs: number;
  readonly fullyDistinctBoards: number;
  readonly degenerateCount: number;
  readonly deliverableFailureCount: number;
  /** Scored candidates from boards carrying no deliberate awkwardness. */
  readonly ordinaryScoredCount: number;
  readonly ordinaryDeliverableFailureCount: number;
  readonly overflowCandidates: number;
  readonly treatmentCandidates: number;
  readonly inferredFontRuns: number;
  readonly metrics: readonly LabMetricV1[];
  readonly results: readonly LabCaseResultV1[];
}

function ratioBp(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : Math.round((numerator / denominator) * 10_000);
}

function hueBucket(hex: string): number | null {
  const value = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  // Achromatic is the honest answer for grey: a composition of five greys has
  // one colour idea, not five, and the degeneracy check is asking exactly that.
  if (maximum - minimum < ACHROMATIC_CHROMA) return null;
  const chroma = maximum - minimum;
  let hue: number;
  if (maximum === r) hue = ((g - b) / chroma) % 6;
  else if (maximum === g) hue = (b - r) / chroma + 2;
  else hue = (r - g) / chroma + 4;
  hue = ((hue * 60) + 360) % 360;
  return Math.floor(hue / 30);
}

/**
 * Is this candidate structurally empty?
 *
 * The reward-hacking direction the evaluators cannot see: every DT3 metric is
 * satisfied by black type on a white ground with nothing else on the page, and a
 * scorecard that reported only adherence would call that a perfect run. So the
 * scorecard counts candidates that carry no image, at most one non-text element,
 * at most one effective hue, no gradient and no stroke — and the gate fails a run
 * where that share rises, whatever adherence did.
 *
 * Computed from the PLAN, not the spec: a spec's palette names tokens, and only
 * the plan knows what colour a token resolved to against this board's kit.
 */
function isDegeneratePlan(plan: DesignMaterializationPlanV2): boolean {
  let images = 0;
  let nonText = 0;
  let gradients = 0;
  let strokes = 0;
  const hues = new Set<number>();
  const addHue = (hex: string): void => {
    const bucket = hueBucket(hex);
    if (bucket !== null) hues.add(bucket);
  };
  if (plan.background.kind === 'color') addHue(plan.background.color.hex);
  for (const element of plan.elements) {
    if (element.kind === 'treatment') continue;
    if (element.kind === 'image') { images += 1; nonText += 1; continue; }
    if (element.kind === 'shape') {
      nonText += 1;
      if (element.fill.kind === 'gradient') { gradients += 1; addHue(element.fill.rendered.hex); }
      else addHue(element.fill.color.hex);
      if (element.stroke && element.stroke.widthPx > 0) { strokes += 1; addHue(element.stroke.color.hex); }
      continue;
    }
    for (const run of element.runs) addHue(run.color.slice(0, 7));
  }
  return images === 0 && nonText <= 1 && hues.size <= 1 && gradients === 0 && strokes === 0;
}

/**
 * Which of its own class's rules did this candidate break?
 *
 * Every rule is computed. A candidate is not "a poster" because a fixture said
 * so — it is a poster's-worth of composition or it is not, and the failures come
 * back as strings so the scorecard can print the reason rather than a count with
 * no cause attached.
 */
function deliverableFailures(
  deliverable: LabDeliverableClassV1,
  spec: DesignCandidateSpecV2,
  findings: readonly DesignFindingV1[],
): readonly string[] {
  const rule = LAB_DELIVERABLE_RULES_V1[deliverable];
  const failures: string[] = [];
  const roles = new Set(spec.elements.filter((element) => element.kind === 'text').map((element) => element.role));
  for (const role of rule.requiredRoles) if (!roles.has(role)) failures.push(`missing-role:${role}`);

  let typeArea = 0;
  for (const element of spec.elements) {
    if (element.kind !== 'text') continue;
    typeArea += element.frame.width * element.frame.height;
    if (rule.safeAreaPm > 0) {
      const inside = element.frame.x >= rule.safeAreaPm
        && element.frame.y >= rule.safeAreaPm
        && element.frame.x + element.frame.width <= 10_000 - rule.safeAreaPm
        && element.frame.y + element.frame.height <= 10_000 - rule.safeAreaPm;
      if (!inside) failures.push(`outside-safe-area:${element.id}`);
    }
  }
  const typeAreaBp = Math.round((typeArea / (10_000 * 10_000)) * 10_000);
  if (typeAreaBp < rule.minTypeAreaBp) failures.push(`type-area:${typeAreaBp}bp<${rule.minTypeAreaBp}bp`);

  const blockers = findings.filter((finding) => finding.severity === 'blocker').length;
  if (blockers > rule.maxBlockers) failures.push(`blockers:${blockers}>${rule.maxBlockers}`);
  return Object.freeze(failures);
}

export interface LabRunOptionsV1 {
  /**
   * Where the candidates come from. Defaults to the hand-authored corpus; DT2's
   * cassette-backed council plugs in here without touching anything downstream.
   * See `labCouncilSeam.ts`.
   */
  readonly source?: LabCandidateSourceV1;
  /**
   * Keep every rendered sample. The blind-review export needs the pixels; a
   * plain gate run does not, and thirty-two megabyte-scale buffers held for no
   * reason is a memory cost with no purpose.
   */
  readonly keepSamples?: boolean;
}

/** Run one case end to end. Exported so a test can drive a single case. */
export async function scoreDesignLabCaseV1(
  board: LabBoardV1,
  entry: LabCaseV1,
  options: LabRunOptionsV1 = {},
): Promise<LabCaseResultV1> {
  const empty = {
    caseId: entry.id, boardId: board.id, deliverable: entry.deliverable,
    awkwardness: entry.awkwardness,
    spec: null, plan: null,
    findings: Object.freeze([]) as readonly DesignFindingV1[],
    measured: Object.freeze([]) as readonly DesignEvaluatorIdV1[],
    silent: Object.freeze([]) as readonly DesignEvaluatorIdV1[],
    textRenders: Object.freeze([]) as readonly LabTextRenderV1[],
    degenerate: false,
    deliverableFailures: Object.freeze([]) as readonly string[],
    carriesTreatment: false,
    inferredFontRuns: 0,
    sample: null,
  } as const;

  const spec = parseDesignCandidateSpecV2(entry.spec);
  if (!spec) return Object.freeze({ ...empty, outcome: Object.freeze({ status: 'unparsed' as const }) });

  const referencePixels = new Map<string, StudioRgba8PixelsV1>(board.referencePixels.map(([digest, pixels]) => [digest, pixels]));
  const context = createDesignResolutionContextV2({
    kit: board.kit,
    referenceFacts: board.referenceFacts.map((facts) => [facts.digest, facts] as const),
    referencePixels: [...referencePixels.entries()],
  });
  const compiled = await compileDesignCandidateV2({
    spec: entry.spec,
    brief: board.brief,
    context,
    hasDocumentSource: board.documentSource !== null,
  });
  if (compiled.code !== 'compiled') {
    return Object.freeze({
      ...empty, spec,
      outcome: Object.freeze({ status: 'compile-refused' as const, code: compiled.code, elementId: compiled.elementId }),
    });
  }

  const plan = compiled.plan;
  const rendered = rasterizeDesignPlanV1({ plan, documentSource: board.documentSource, referencePixels });
  if (rendered.code !== 'rendered') {
    return Object.freeze({
      ...empty, spec, plan,
      outcome: Object.freeze({
        status: 'render-refused' as const,
        code: rendered.code, elementId: rendered.elementId, detail: rendered.detail,
      }),
    });
  }

  const report = evaluateDesignCandidateV1({ spec, render: rendered.sample, kit: board.kit });
  return Object.freeze({
    caseId: entry.id,
    boardId: board.id,
    deliverable: entry.deliverable,
    awkwardness: entry.awkwardness,
    outcome: Object.freeze({ status: 'scored' as const }),
    spec,
    plan,
    findings: report.findings,
    measured: report.summary.measured,
    silent: report.summary.silent,
    textRenders: rendered.textRenders,
    degenerate: isDegeneratePlan(plan),
    deliverableFailures: deliverableFailures(entry.deliverable, spec, report.findings),
    carriesTreatment: rendered.notes.treatmentElements > 0,
    inferredFontRuns: rendered.notes.inferredFontRuns,
    sample: options.keepSamples ? rendered.sample : null,
  });
}

function countBy<T extends string>(values: readonly T[]): readonly (readonly [T, number])[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.freeze([...counts.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map((entry) => Object.freeze(entry)));
}

/**
 * Metrics, in one place, each with the direction that counts as worse.
 *
 * The direction is not decoration: it is what makes the regression gate able to
 * tell an improvement from a regression without a human reading the diff. A
 * metric with no stated direction can only ever be compared for inequality,
 * which would make every change a regression and teach everyone to pass
 * `--update`.
 */
function buildMetrics(scorecard: Omit<LabScorecardV1, 'metrics'>): readonly LabMetricV1[] {
  const scored = scorecard.scoredCount;
  const metrics: LabMetricV1[] = [
    { id: 'corpus.cases', label: 'corpus cases', value: scorecard.caseCount, better: 'higher', tolerance: 0 },
    { id: 'corpus.scored', label: 'candidates scored', value: scored, better: 'higher', tolerance: 0 },
    { id: 'corpus.unparsed', label: 'specs the grammar refused', value: scorecard.unparsedCount, better: 'lower', tolerance: 0 },
    { id: 'compile.refusalRateBp', label: 'DT1 compile refusal rate', value: ratioBp(scorecard.compileRefusedCount, scorecard.caseCount), better: 'lower', tolerance: 0 },
    { id: 'render.refusalRateBp', label: 'lab render refusal rate', value: ratioBp(scorecard.renderRefusedCount, scorecard.caseCount), better: 'lower', tolerance: 0 },
    { id: 'findings.adherenceBp', label: 'adherence (pass findings / all findings)', value: ratioBp(scorecard.passCount, scorecard.findingCount), better: 'higher', tolerance: 50 },
    { id: 'findings.blockers', label: 'blocker findings', value: scorecard.blockerCount, better: 'lower', tolerance: 0 },
    { id: 'findings.concerns', label: 'concern findings', value: scorecard.concernCount, better: 'lower', tolerance: 0 },
    { id: 'distinctness.pairRateBp', label: 'pairwise-distinct rate', value: ratioBp(scorecard.distinctPairs, scorecard.totalPairs), better: 'higher', tolerance: 0 },
    { id: 'distinctness.fullyDistinctBoards', label: 'boards with no collapsed pair', value: scorecard.fullyDistinctBoards, better: 'higher', tolerance: 0 },
    { id: 'quality.degenerateShareBp', label: 'structurally degenerate share', value: ratioBp(scorecard.degenerateCount, scored), better: 'lower', tolerance: 0 },
    { id: 'quality.deliverableFailureShareBp', label: 'candidates failing their own class', value: ratioBp(scorecard.deliverableFailureCount, scored), better: 'lower', tolerance: 0 },
    { id: 'quality.ordinaryDeliverableFailureShareBp', label: 'ordinary candidates failing their own class', value: ratioBp(scorecard.ordinaryDeliverableFailureCount, scorecard.ordinaryScoredCount), better: 'lower', tolerance: 0 },
    { id: 'quality.overflowShareBp', label: 'candidates with measured copy overflow', value: ratioBp(scorecard.overflowCandidates, scored), better: 'lower', tolerance: 0 },
  ];
  for (const stat of scorecard.evaluatorStats) {
    metrics.push({
      id: `evaluator.${stat.evaluator}.measured`,
      label: `${stat.evaluator}: candidates measured`,
      value: stat.measuredCandidates, better: 'higher', tolerance: 0,
    });
    // A pass rate over nothing is not 100%; it is nothing. Recording -1 keeps
    // the metric present (so a baseline notices when an evaluator goes silent)
    // without ever letting "measured nothing" read as "found nothing wrong".
    metrics.push({
      id: `evaluator.${stat.evaluator}.passRateBp`,
      label: `${stat.evaluator}: pass rate over its own findings`,
      value: stat.passRateBp ?? -1, better: 'higher', tolerance: 50,
    });
  }
  return Object.freeze(metrics.map((metric) => Object.freeze(metric)));
}

/**
 * Run the whole corpus and build the scorecard.
 *
 * Sequential rather than concurrent: the whole point of this artifact is that
 * two runs produce identical output, and a `Promise.all` over thirty-two
 * compiles would be fine today and a source of ordering-dependent aggregation
 * the first time someone adds a shared cache.
 */
export async function runDesignLabV1(options: LabRunOptionsV1 = {}): Promise<LabScorecardV1> {
  const source = options.source ?? labCorpusSourceV1();
  const boards = source.boards();
  const cases = designLabCasesV1(boards);
  const corpusDigest = await sha256Text(JSON.stringify(cases.map((entry) => [entry.id, entry.spec])));

  const results: LabCaseResultV1[] = [];
  for (const board of boards) {
    for (const entry of board.cases) results.push(await scoreDesignLabCaseV1(board, entry, options));
  }

  const scored = results.filter((result) => result.outcome.status === 'scored');
  const compileRefusalCodes = countBy(results
    .map((result) => result.outcome)
    .filter((outcome): outcome is Extract<LabCaseOutcomeV1, { status: 'compile-refused' }> => outcome.status === 'compile-refused')
    .map((outcome) => outcome.code));
  const renderRefusalCodes = countBy(results
    .map((result) => result.outcome)
    .filter((outcome): outcome is Extract<LabCaseOutcomeV1, { status: 'render-refused' }> => outcome.status === 'render-refused')
    .map((outcome) => outcome.code));

  const evaluatorStats: LabEvaluatorStatV1[] = DESIGN_EVALUATOR_IDS_V1.map((evaluator) => {
    let measuredCandidates = 0;
    let silentCandidates = 0;
    let findingCount = 0;
    let passCount = 0;
    let advisoryCount = 0;
    let concernCount = 0;
    let blockerCount = 0;
    const emitted = new Set<DesignFindingV1['metric']>();
    for (const result of scored) {
      if (result.measured.includes(evaluator)) measuredCandidates += 1;
      else if (result.silent.includes(evaluator)) silentCandidates += 1;
      for (const finding of result.findings) {
        if (finding.evaluator !== evaluator) continue;
        emitted.add(finding.metric);
        findingCount += 1;
        if (finding.severity === 'pass') passCount += 1;
        else if (finding.severity === 'advisory') advisoryCount += 1;
        else if (finding.severity === 'concern') concernCount += 1;
        else blockerCount += 1;
      }
    }
    return Object.freeze({
      evaluator,
      pending: Object.keys(DESIGN_EVALUATOR_PENDING_REASONS_V1).includes(evaluator),
      measuredCandidates, silentCandidates, findingCount,
      passCount, advisoryCount, concernCount, blockerCount,
      passRateBp: findingCount === 0 ? null : ratioBp(passCount, findingCount),
      metrics: Object.freeze([...emitted].sort()),
    });
  });

  let findingCount = 0;
  let passCount = 0;
  let advisoryCount = 0;
  let concernCount = 0;
  let blockerCount = 0;
  for (const result of scored) {
    for (const finding of result.findings) {
      findingCount += 1;
      if (finding.severity === 'pass') passCount += 1;
      else if (finding.severity === 'advisory') advisoryCount += 1;
      else if (finding.severity === 'concern') concernCount += 1;
      else blockerCount += 1;
    }
  }

  let distinctPairs = 0;
  let totalPairs = 0;
  let fullyDistinctBoards = 0;
  let boardsAssessed = 0;
  for (const board of boards) {
    const entries = scored
      .filter((result) => result.boardId === board.id && result.spec !== null)
      .map((result) => ({ id: result.caseId, spec: result.spec! }));
    if (entries.length < 2) continue;
    const assessment = assessDesignSetDistinctnessV2(entries);
    // A board the distinctness module cannot assess is NOT counted as distinct.
    // Counting it would let a corpus change that broke the assessment read as a
    // perfect distinctness score.
    if (!assessment) continue;
    boardsAssessed += 1;
    totalPairs += assessment.pairs.length;
    distinctPairs += assessment.pairs.filter((pair) => pair.distinct).length;
    if (assessment.distinct) fullyDistinctBoards += 1;
  }

  const partial: Omit<LabScorecardV1, 'metrics'> = {
    version: DESIGN_LAB_SCORECARD_V1,
    corpusDigest,
    sourceId: source.id,
    provenance: source.provenance,
    caseCount: cases.length,
    boardCount: boards.length,
    scoredCount: scored.length,
    unparsedCount: results.filter((result) => result.outcome.status === 'unparsed').length,
    compileRefusedCount: results.filter((result) => result.outcome.status === 'compile-refused').length,
    renderRefusedCount: results.filter((result) => result.outcome.status === 'render-refused').length,
    compileRefusalCodes,
    renderRefusalCodes,
    evaluatorStats: Object.freeze(evaluatorStats),
    findingCount, passCount, advisoryCount, concernCount, blockerCount,
    boardsAssessed, distinctPairs, totalPairs, fullyDistinctBoards,
    degenerateCount: scored.filter((result) => result.degenerate).length,
    deliverableFailureCount: scored.filter((result) => result.deliverableFailures.length > 0).length,
    ordinaryScoredCount: scored.filter((result) => result.awkwardness.length === 0).length,
    ordinaryDeliverableFailureCount: scored
      .filter((result) => result.awkwardness.length === 0 && result.deliverableFailures.length > 0).length,
    overflowCandidates: scored.filter((result) => result.textRenders.some((render) => render.overflow)).length,
    treatmentCandidates: scored.filter((result) => result.carriesTreatment).length,
    inferredFontRuns: scored.reduce((total, result) => total + result.inferredFontRuns, 0),
    results: Object.freeze(results),
  };
  return Object.freeze({ ...partial, metrics: buildMetrics(partial) });
}

/**
 * The header. It states what the scorecard can and cannot prove, because a
 * number with no stated scope is read as proving more than it does — which is
 * precisely how "our evaluators are green" becomes "our designs are good".
 */
export const LAB_SCORECARD_HEADER_V1: readonly string[] = Object.freeze([
  'design:eval — Creative Studio quality lab (DT8)',
  '',
  'WHAT THIS CAN PROVE',
  '  · That DT1 compiles a fixed set of specifications the same way it did at the baseline,',
  '    and refuses the same ones for the same stated reasons.',
  '  · That DT3\'s evaluators measure the same things on the same rendered pixels, and that',
  '    a change to either has not silently moved contrast, palette, layout or legibility.',
  '  · That the corpus still produces structurally DISTINCT directions rather than',
  '    variations of one composition, and that adherence was not bought by emptiness.',
  '',
  'WHAT THIS CANNOT PROVE',
  '  · That any of these candidates is good design. Every number here is a conformance',
  '    measurement; taste, brand fidelity and client readiness are not in this file.',
  '  · That a model proposes good designs. The corpus specifications are hand-authored;',
  '    DT2\'s council is not in this loop yet (see labCouncilSeam.ts).',
  '  · Anything about real typefaces. Text is laid out by the shipped wrapper over the',
  '    lab\'s modelled advances, and glyphs are painted as a stem-coverage model.',
  '  · Anything about the treatment layer. Document-wide adjustments need the GPU op',
  '    graph and are counted, not rendered.',
  '',
  'The program does not claim senior-designer quality. That claim needs the blinded review',
  'in labBlindReview.ts, run with outside professionals. It has not been run.',
]);

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + ' '.repeat(width - value.length);
}

/** The printed scorecard, as lines. Deterministic; no clock, no colour codes. */
export function renderDesignLabScorecardV1(scorecard: LabScorecardV1): readonly string[] {
  const lines: string[] = [...LAB_SCORECARD_HEADER_V1, ''];
  lines.push(`corpus digest   ${scorecard.corpusDigest}`);
  lines.push(`candidate source ${scorecard.sourceId} (${scorecard.provenance})`);
  lines.push(`cases           ${scorecard.caseCount} across ${scorecard.boardCount} boards`);
  lines.push(`scored          ${scorecard.scoredCount}`);
  lines.push(`compile refused ${scorecard.compileRefusedCount}  ${scorecard.compileRefusalCodes.map(([code, count]) => `${code} ×${count}`).join(' ') || '—'}`);
  lines.push(`render refused  ${scorecard.renderRefusedCount}  ${scorecard.renderRefusalCodes.map(([code, count]) => `${code} ×${count}`).join(' ') || '—'}`);
  lines.push(`grammar refused ${scorecard.unparsedCount}`);
  lines.push('');
  lines.push('EVALUATORS                measured  silent  findings   pass  advisory  concern  blocker   pass-rate');
  for (const stat of scorecard.evaluatorStats) {
    lines.push(
      `  ${pad(stat.evaluator, 24)}${pad(String(stat.measuredCandidates), 10)}${pad(String(stat.silentCandidates), 8)}`
      + `${pad(String(stat.findingCount), 10)}${pad(String(stat.passCount), 7)}${pad(String(stat.advisoryCount), 10)}`
      + `${pad(String(stat.concernCount), 9)}${pad(String(stat.blockerCount), 9)}`
      + `${stat.pending ? 'NOT IMPLEMENTED' : stat.passRateBp === null ? 'measured nothing' : `${(stat.passRateBp / 100).toFixed(2)}%`}`,
    );
  }
  lines.push('');
  lines.push('ADHERENCE AND DISTINCTNESS  (reported together on purpose: adherence alone is gameable)');
  lines.push(`  adherence               ${(ratioBp(scorecard.passCount, scorecard.findingCount) / 100).toFixed(2)}%  (${scorecard.passCount}/${scorecard.findingCount} findings)`);
  lines.push(`  distinct pairs          ${(ratioBp(scorecard.distinctPairs, scorecard.totalPairs) / 100).toFixed(2)}%  (${scorecard.distinctPairs}/${scorecard.totalPairs} across ${scorecard.boardsAssessed} boards)`);
  lines.push(`  fully distinct boards   ${scorecard.fullyDistinctBoards}/${scorecard.boardsAssessed}`);
  lines.push(`  degenerate candidates   ${scorecard.degenerateCount}/${scorecard.scoredCount}  (no image, <=1 non-text element, <=1 hue, no gradient, no stroke)`);
  lines.push(`  failing their own class ${scorecard.deliverableFailureCount}/${scorecard.scoredCount}  (of which ordinary: ${scorecard.ordinaryDeliverableFailureCount}/${scorecard.ordinaryScoredCount})`);
  lines.push(`  measured copy overflow  ${scorecard.overflowCandidates}/${scorecard.scoredCount}`);
  lines.push(`  carrying a treatment    ${scorecard.treatmentCandidates}/${scorecard.scoredCount}  (NOT rasterized; a treatment could move these results)`);
  lines.push('');
  lines.push('METRICS THAT ARE NOT DISCRIMINATING ON THIS CORPUS');
  lines.push('  A metric every candidate passes, or every candidate fails, cannot detect a change in');
  lines.push('  that direction. It is still gated — it just is not currently telling anyone anything.');
  const undiscriminating = scorecard.evaluatorStats.filter(
    (stat) => !stat.pending && stat.findingCount > 0 && (stat.passRateBp === 0 || stat.passRateBp === 10_000),
  );
  if (undiscriminating.length === 0) lines.push('  none');
  for (const stat of undiscriminating) {
    lines.push(`  ${pad(stat.evaluator, 24)}${stat.passRateBp === 0 ? 'floored' : 'ceilinged'} at ${(stat.passRateBp! / 100).toFixed(0)}% over ${stat.findingCount} findings`);
    // DT3's own method note, printed where the number is easiest to over-read.
    // `small-size-legibility` floors at 0% on this corpus, and a reader who is
    // not told the method will conclude the corpus is illegible. It is not: the
    // metric is contrast retained after 4x and 8x downsampling, and the lab
    // paints glyphs as sparse coverage bars over the x-height band, which loses
    // far more under a box average than a real letterform does. The floor is a
    // fact about the LAB'S RENDER, and stating the method is what lets a reader
    // see that without having to read the rasterizer.
    for (const metric of stat.metrics) {
      const caveat = DESIGN_METRIC_CAVEATS_V1[metric];
      if (caveat) lines.push(`  ${pad('', 24)}  ${metric}: ${caveat}`);
    }
  }
  for (const [id, reason] of Object.entries(DESIGN_EVALUATOR_PENDING_REASONS_V1)) {
    lines.push(`  ${pad(id, 24)}NOT IMPLEMENTED — ${reason}`);
  }
  lines.push('');
  // Every caveated metric this run actually produced, whether or not its
  // evaluator was discriminating. Driven off emitted findings, so a metric that
  // stopped being measured stops being described.
  const caveated = scorecard.evaluatorStats
    .flatMap((stat) => stat.metrics)
    .filter((metric) => DESIGN_METRIC_CAVEATS_V1[metric] !== undefined);
  if (caveated.length > 0) {
    lines.push('METHOD CAVEATS (DT3\'s own, for metrics this run produced)');
    lines.push('  A number whose method is not stated gets read as stronger evidence than it is.');
    for (const metric of caveated) lines.push(`  ${pad(metric, 30)}${DESIGN_METRIC_CAVEATS_V1[metric]!}`);
    lines.push('');
  }
  lines.push('CANDIDATES FAILING THEIR DELIVERABLE CLASS');
  const failures = scorecard.results.filter((result) => result.deliverableFailures.length > 0);
  if (failures.length === 0) lines.push('  none');
  for (const result of failures) {
    lines.push(`  ${pad(result.caseId, 32)}${result.deliverable}  ${result.deliverableFailures.join(', ')}`);
  }
  return Object.freeze(lines);
}

export type LabRunVerdictV1 =
  | Readonly<{ readonly ok: true; readonly reasons: readonly string[] }>
  | Readonly<{ readonly ok: false; readonly reasons: readonly string[] }>;

/**
 * The absolute floors, checked before any baseline comparison.
 *
 * This is the reward-hacking cap: a run that collapses to one composition, or
 * fills up with structurally empty candidates, fails HERE — at 100% adherence,
 * against an empty baseline, on a first run with nothing to compare to.
 */
export function assessDesignLabRunV1(scorecard: LabScorecardV1): LabRunVerdictV1 {
  const reasons: string[] = [];
  const distinctBp = ratioBp(scorecard.distinctPairs, scorecard.totalPairs);
  const degenerateBp = ratioBp(scorecard.degenerateCount, scorecard.scoredCount);
  const classFailureBp = ratioBp(scorecard.ordinaryDeliverableFailureCount, scorecard.ordinaryScoredCount);
  if (scorecard.scoredCount === 0) {
    reasons.push('no candidate was scored: a corpus that produces no measurement cannot pass');
  }
  if (scorecard.totalPairs === 0) {
    reasons.push('no board produced a comparable pair, so distinctness was not measured at all');
  } else if (distinctBp < LAB_QUALITY_FLOORS_V1.distinctPairRateBp) {
    reasons.push(
      `distinctness collapsed: ${(distinctBp / 100).toFixed(2)}% of pairs are distinct, floor is `
      + `${(LAB_QUALITY_FLOORS_V1.distinctPairRateBp / 100).toFixed(2)}% — adherence does not buy this back`,
    );
  }
  if (degenerateBp > LAB_QUALITY_FLOORS_V1.maxDegenerateShareBp) {
    reasons.push(
      `${(degenerateBp / 100).toFixed(2)}% of scored candidates are structurally degenerate, ceiling is `
      + `${(LAB_QUALITY_FLOORS_V1.maxDegenerateShareBp / 100).toFixed(2)}%`,
    );
  }
  if (scorecard.ordinaryScoredCount === 0) {
    reasons.push('no ordinary (non-awkward) candidate was scored, so the class floor measured nothing');
  } else if (classFailureBp > LAB_QUALITY_FLOORS_V1.maxOrdinaryDeliverableFailureShareBp) {
    reasons.push(
      `${(classFailureBp / 100).toFixed(2)}% of ORDINARY candidates fail their own deliverable class, ceiling is `
      + `${(LAB_QUALITY_FLOORS_V1.maxOrdinaryDeliverableFailureShareBp / 100).toFixed(2)}%`,
    );
  }
  return reasons.length === 0
    ? Object.freeze({ ok: true as const, reasons: Object.freeze([]) })
    : Object.freeze({ ok: false as const, reasons: Object.freeze(reasons) });
}
