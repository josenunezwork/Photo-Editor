/**
 * The production manifest (DT7): what each deliverable actually is, measured.
 *
 * A manifest is a RECORD, not a certificate. A deliverable that fails an
 * evaluator at its own size — body copy that fell below the class minimum after
 * the reflow, a headline that crossed the trim on the story crop — is listed as
 * failing, with the number. That is the whole point: a delivery package that
 * always reports success is indistinguishable from one that never measured
 * anything, and the second is what the Studio shipped before this lane.
 *
 * Three deliberate shapes guard against exactly that:
 *
 * 1. **`DeliveryEvaluationV1` is a discriminated union.** "Not measured" is a
 *    variant with a reason, never an empty findings array. An empty array reads
 *    as "nothing wrong" at every call site that renders one.
 * 2. **A render sample whose size does not match the deliverable is refused, not
 *    used.** Findings taken against the wrong rectangle are numbers about a
 *    different picture; they would report a clean safe area for a composition
 *    whose type is off the page.
 * 3. **`status` cannot be `passing` while anything failed or went unmeasured.**
 *    Failing beats unmeasured beats passing, and each of the three is reachable
 *    from a real input.
 *
 * The class checks are DT7's own, kept separate from DT3's findings and labelled
 * as such. They are not an imitation of DT3: they need two facts a design
 * evaluator does not have — the physical density and the class's declared safe
 * area and minimum body size — and pretending they came out of the evaluator
 * registry would misattribute them.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import {
  createDesignEvaluationRegistryV1,
  evaluateDesignCandidateV1,
  summariseDesignFindingsV1,
  type DesignEvaluationSummaryV1,
} from '@/lib/automation/studio/evaluators/designEvaluation';
import type {
  BrandKitFactsV1,
  DesignFindingSeverityV1,
  DesignFindingV1,
  DesignMetricUnitV1,
  DesignRenderSampleV1,
} from '@/lib/automation/studio/evaluators/evaluatorPort';
import {
  DESIGN_LAYOUT_UNITS_V2,
  type DesignCandidateSpecV2,
  type DesignTextElementV2,
  type DesignTypeStepIdV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import {
  DELIVERY_COLOR_PROFILE_CLAIM_V1,
  deliverableBodySizeTargetPermilleV1,
  deliverableSafeAreaPermilleV1,
  type DeliverableClassIdV1,
  type DeliverableClassV1,
  type DeliverableGeometryV1,
  type DeliverableIntentV1,
  type DeliverableMediumV1,
} from './deliverableCatalogue';
import type {
  DeliverableRefusalCodeV1, DeliveryFlagIdV1, DeliveryPlanEntryV1, DeliveryPlanV1,
} from './deliveryPlan';
import { dimensionText } from '@/lib/shell/copyFormat';

export const DELIVERY_MANIFEST_V1 = 'delivery-manifest-v1' as const;

/** Formats a deliverable can leave as. The raster set is the shipped export set. */
export type DeliveryFormatIdV1 =
  | 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff' | 'bmp' | 'pdf'
  | 'svg' | 'tokens-json' | 'tokens-css';

export type DeliveryUnmeasuredReasonV1 =
  | 'deliverable-refused'
  | 'no-render-sample'
  | 'render-size-mismatch';

export const DELIVERY_UNMEASURED_LEGEND_V1: Readonly<Record<DeliveryUnmeasuredReasonV1, string>> = Object.freeze({
  'deliverable-refused': 'the deliverable was never produced, so there was nothing to measure',
  'no-render-sample': 'no render of this deliverable was supplied; findings from another size would be about another picture',
  'render-size-mismatch': 'the supplied render is not this deliverable size; measuring it would report the wrong rectangle',
});

export type DeliveryEvaluationV1 =
  | Readonly<{
    readonly kind: 'measured';
    readonly findings: readonly DesignFindingV1[];
    readonly summary: DesignEvaluationSummaryV1;
    readonly renderWidth: number;
    readonly renderHeight: number;
  }>
  | Readonly<{ readonly kind: 'not-measured'; readonly reason: DeliveryUnmeasuredReasonV1 }>;

/**
 * The checks that need the CLASS, not just the design.
 *
 * - `body-type-size` — the smallest type used by a `body` or `caption` element,
 *   against the class's minimum body size expressed in the same permille-of-min-
 *   edge unit the grammar sizes type in.
 * - `safe-area` — the worst shortfall of any text frame against the class's
 *   per-edge safe area, which includes the bleed. A frame inside the trim but
 *   outside the safe area is a concern; a frame crossing the trim gets cut off
 *   and is a blocker.
 * - `media-fit` — how far the class's media canvas is over the shipped
 *   preparation limits, as a ratio. 10000 is exactly at the limit.
 * - `type-scale-divergence` — how far the type scale outran the geometry scale
 *   across the reflow. V2 pins type to the canvas min edge and DT7 scales frames
 *   by the contain ratio; on an aspect change those differ, and copy that grows
 *   faster than the box holding it is the single most likely way an adaptation
 *   goes wrong. This is the number that would be 10000 if it had not happened.
 */
export type DeliveryClassCheckIdV1 =
  | 'body-type-size' | 'safe-area' | 'media-fit' | 'type-scale-divergence';

export interface DeliveryClassCheckV1 {
  readonly check: DeliveryClassCheckIdV1;
  /** The spec element this is about, or `null` for a whole-deliverable fact. */
  readonly elementId: string | null;
  readonly severity: DesignFindingSeverityV1;
  readonly observedBp: number;
  readonly targetLoBp: number | null;
  readonly targetHiBp: number | null;
  readonly unit: DesignMetricUnitV1;
}

export const DELIVERY_CLASS_CHECK_LEGEND_V1: Readonly<Record<DeliveryClassCheckIdV1, string>> = Object.freeze({
  'body-type-size': 'smallest body/caption type size, permille of the media canvas min edge, against the class minimum',
  'safe-area': 'worst safe-area shortfall of a text frame, permille of the media edge; 0 or less is inside',
  'media-fit': 'media canvas against the shipped preparation limits as a ratio; 10000 is exactly at the limit',
  'type-scale-divergence': 'type scale divided by geometry scale across the reflow, as a ratio; 10000 is no divergence',
});

/**
 * How far the type scale may outrun the geometry scale before it is a concern.
 *
 * Ten percent, stated once. Below it the type is the same weight of voice it was
 * authored at; beyond it the copy is materially larger relative to its box than
 * anybody chose, and a box that was full is now overflowing.
 */
export const DELIVERY_TYPE_DIVERGENCE_TOLERANCE_BP_V1 = 1_000 as const;

/** Failing beats unmeasured beats passing; `refused` is its own state. */
export type DeliveryStatusV1 = 'passing' | 'failing' | 'unmeasured' | 'refused';

export interface DeliveryManifestEntryV1 {
  readonly classId: DeliverableClassIdV1;
  readonly label: string;
  readonly medium: DeliverableMediumV1;
  readonly intent: DeliverableIntentV1;
  readonly format: DeliveryFormatIdV1;
  readonly colorProfile: typeof DELIVERY_COLOR_PROFILE_CLAIM_V1;
  readonly dpi: number;
  readonly trimWidthUm: number;
  readonly trimHeightUm: number;
  readonly geometry: DeliverableGeometryV1;
  /** `null` for a refused deliverable: there is no compiled spec to identify. */
  readonly specDigest: Sha256Hex | null;
  readonly resolutionDigest: Sha256Hex | null;
  readonly brandKitDigest: Sha256Hex | null;
  readonly evidenceDigest: Sha256Hex | null;
  readonly evaluation: DeliveryEvaluationV1;
  readonly classChecks: readonly DeliveryClassCheckV1[];
  readonly flags: readonly DeliveryFlagIdV1[];
  readonly droppedElementIds: readonly string[];
  readonly undeclaredElementIds: readonly string[];
  /**
   * Why this deliverable was never produced, and which element caused it.
   * Non-null exactly when `status === 'refused'`.
   *
   * The plan already knows both — `DeliverableOutcomeV1`'s refused arm carries
   * `code` and `elementId` — and the manifest used to drop them on the floor,
   * so a refused row read as `[refused] … findings=not-measured` with no cause
   * at all. Two refusals in one package, one legible and one mute, in the
   * artifact this module's own header calls a record rather than a certificate.
   */
  readonly refusalCode: DeliverableRefusalCodeV1 | null;
  readonly refusalElementId: string | null;
  readonly status: DeliveryStatusV1;
}

export interface DeliveryManifestV1 {
  readonly version: typeof DELIVERY_MANIFEST_V1;
  readonly kind: 'delivery-manifest-v1';
  readonly sourceSpecDigest: Sha256Hex;
  readonly reflowDigest: Sha256Hex | null;
  readonly colorProfile: typeof DELIVERY_COLOR_PROFILE_CLAIM_V1;
  readonly entries: readonly DeliveryManifestEntryV1[];
  readonly passingCount: number;
  readonly failingCount: number;
  readonly unmeasuredCount: number;
  readonly refusedCount: number;
}

/**
 * A render of one deliverable, keyed by class. Injected rather than produced
 * here: rendering needs the WebGL host and a font stack, and a manifest module
 * that could invent a sample is a manifest module that could invent a finding.
 */
export type DeliveryRenderSourceV1 = (classId: DeliverableClassIdV1) => DesignRenderSampleV1 | null;

function severeEnoughToFail(severity: DesignFindingSeverityV1): boolean {
  return severity === 'concern' || severity === 'blocker';
}

function textElements(spec: DesignCandidateSpecV2): readonly DesignTextElementV2[] {
  return spec.elements.filter((element): element is DesignTextElementV2 => element.kind === 'text');
}

/**
 * The smallest type size, in permille of the canvas min edge, used by any run of
 * a body or caption element. `null` when the deliverable sets no body copy at
 * all — which is a fact, not a pass, and is reported by omitting the check
 * rather than by emitting a passing one.
 */
function smallestBodySizePermille(spec: DesignCandidateSpecV2): Readonly<{
  readonly elementId: string; readonly sizePm: number;
}> | null {
  const sizes = new Map<DesignTypeStepIdV2, number>(spec.typeScale.steps.map((step) => [step.id, step.sizePm]));
  let worst: { elementId: string; sizePm: number } | null = null;
  for (const element of textElements(spec)) {
    if (element.role !== 'body' && element.role !== 'caption') continue;
    for (const run of element.runs) {
      const sizePm = sizes.get(run.step);
      if (sizePm === undefined) continue;
      if (!worst || sizePm < worst.sizePm) worst = { elementId: element.id, sizePm };
    }
  }
  return worst ? Object.freeze(worst) : null;
}

function bodyTypeCheck(spec: DesignCandidateSpecV2, entryClass: DeliverableClassV1): DeliveryClassCheckV1 | null {
  const smallest = smallestBodySizePermille(spec);
  if (!smallest) return null;
  const target = deliverableBodySizeTargetPermilleV1(entryClass);
  // Half the class minimum is where type stops being small and starts being
  // decorative: at that point nobody reads it, so it is a blocker rather than a
  // concern. The boundary is stated here because it is a judgement, not a
  // measurement, and burying it inside a ternary would hide that.
  const severity: DesignFindingSeverityV1 = smallest.sizePm >= target
    ? 'pass'
    : smallest.sizePm * 2 < target ? 'blocker' : 'concern';
  return Object.freeze({
    check: 'body-type-size' as const,
    elementId: smallest.elementId,
    severity,
    observedBp: smallest.sizePm,
    targetLoBp: target,
    targetHiBp: null,
    unit: 'permille' as const,
  });
}

function safeAreaChecks(
  spec: DesignCandidateSpecV2,
  entryClass: DeliverableClassV1,
  geometry: DeliverableGeometryV1,
): readonly DeliveryClassCheckV1[] {
  const safe = deliverableSafeAreaPermilleV1(entryClass);
  const bleedX = geometry.mediaWidthPx > 0
    ? Math.round((geometry.bleedPx * DESIGN_LAYOUT_UNITS_V2) / geometry.mediaWidthPx) : 0;
  const bleedY = geometry.mediaHeightPx > 0
    ? Math.round((geometry.bleedPx * DESIGN_LAYOUT_UNITS_V2) / geometry.mediaHeightPx) : 0;
  const checks: DeliveryClassCheckV1[] = [];
  for (const element of textElements(spec)) {
    const left = element.frame.x;
    const top = element.frame.y;
    const right = DESIGN_LAYOUT_UNITS_V2 - (element.frame.x + element.frame.width);
    const bottom = DESIGN_LAYOUT_UNITS_V2 - (element.frame.y + element.frame.height);
    const shortfall = Math.max(
      safe.left - left, safe.right - right, safe.top - top, safe.bottom - bottom,
    );
    // Crossing the trim is categorically different from sitting inside the trim
    // but outside the safe area: one is cut off by the guillotine, the other is
    // merely tight. A screen class has no bleed, so its trim IS its edge.
    const crossesTrim = left < bleedX || right < bleedX || top < bleedY || bottom < bleedY;
    const severity: DesignFindingSeverityV1 = crossesTrim && geometry.bleedPx > 0
      ? 'blocker'
      : shortfall <= 0 ? 'pass' : 'concern';
    checks.push(Object.freeze({
      check: 'safe-area' as const,
      elementId: element.id,
      severity,
      observedBp: shortfall,
      targetLoBp: null,
      targetHiBp: 0,
      unit: 'permille' as const,
    }));
  }
  return Object.freeze(checks);
}

function mediaFitCheck(entry: DeliveryPlanEntryV1): DeliveryClassCheckV1 {
  const { producibility } = entry;
  const edgeRatio = producibility.limitEdgePx > 0
    ? Math.round((producibility.maxEdgePx * 10_000) / producibility.limitEdgePx) : 0;
  const pixelRatio = producibility.limitPixels > 0
    ? Math.round((producibility.mediaPixels * 10_000) / producibility.limitPixels) : 0;
  const observedBp = Math.max(edgeRatio, pixelRatio);
  return Object.freeze({
    check: 'media-fit' as const,
    elementId: null,
    severity: producibility.code === 'producible' ? ('pass' as const) : ('blocker' as const),
    observedBp,
    targetLoBp: null,
    targetHiBp: 10_000,
    unit: 'bp-ratio' as const,
  });
}

function typeDivergenceCheck(
  geometryScaleBp: number,
  typeScaleBp: number,
): DeliveryClassCheckV1 {
  // A zero geometry scale cannot happen for a planned deliverable (the canvas has
  // whole positive edges), but dividing by it would report Infinity as a metric.
  const observedBp = geometryScaleBp > 0
    ? Math.round((typeScaleBp * 10_000) / geometryScaleBp)
    : 0;
  const drift = Math.abs(observedBp - 10_000);
  return Object.freeze({
    check: 'type-scale-divergence' as const,
    elementId: null,
    severity: drift <= DELIVERY_TYPE_DIVERGENCE_TOLERANCE_BP_V1 ? ('pass' as const) : ('concern' as const),
    observedBp,
    targetLoBp: 10_000 - DELIVERY_TYPE_DIVERGENCE_TOLERANCE_BP_V1,
    targetHiBp: 10_000 + DELIVERY_TYPE_DIVERGENCE_TOLERANCE_BP_V1,
    unit: 'bp-ratio' as const,
  });
}

function evaluateEntry(
  entry: DeliveryPlanEntryV1,
  render: DesignRenderSampleV1 | null,
  kit: BrandKitFactsV1 | null,
): DeliveryEvaluationV1 {
  if (entry.outcome.kind !== 'planned') {
    return Object.freeze({ kind: 'not-measured' as const, reason: 'deliverable-refused' as const });
  }
  if (!render) return Object.freeze({ kind: 'not-measured' as const, reason: 'no-render-sample' as const });
  if (render.width !== entry.outcome.plan.canvasWidth || render.height !== entry.outcome.plan.canvasHeight) {
    return Object.freeze({ kind: 'not-measured' as const, reason: 'render-size-mismatch' as const });
  }
  const report = evaluateDesignCandidateV1({ spec: entry.outcome.spec, render, kit });
  return Object.freeze({
    kind: 'measured' as const,
    findings: report.findings,
    summary: report.summary,
    renderWidth: render.width,
    renderHeight: render.height,
  });
}

function statusFor(evaluation: DeliveryEvaluationV1, checks: readonly DeliveryClassCheckV1[], planned: boolean): DeliveryStatusV1 {
  if (!planned) return 'refused';
  const checksFail = checks.some((check) => severeEnoughToFail(check.severity));
  const findingsFail = evaluation.kind === 'measured' && severeEnoughToFail(evaluation.summary.worstSeverity);
  if (checksFail || findingsFail) return 'failing';
  return evaluation.kind === 'measured' ? 'passing' : 'unmeasured';
}

/**
 * Build the manifest for a delivery plan.
 *
 * `format` is the format this package is being handed over in; it is recorded per
 * entry because "the same design as a PDF and as a PNG" are two deliverables with
 * two different sets of things that can go wrong.
 *
 * `evidenceDigest` binds the manifest to the evidence pack the direction was
 * chosen on. It is supplied rather than computed because the evidence pack
 * belongs to the Studio session, and a manifest that computed its own would be
 * binding itself to itself.
 */
export function buildDeliveryManifestV1(input: Readonly<{
  readonly plan: DeliveryPlanV1;
  readonly format: DeliveryFormatIdV1;
  readonly evidenceDigest: Sha256Hex | null;
  readonly kit: BrandKitFactsV1 | null;
  readonly renders: DeliveryRenderSourceV1;
}>): DeliveryManifestV1 {
  const entries: DeliveryManifestEntryV1[] = [];
  for (const entry of input.plan.entries) {
    const planned = entry.outcome.kind === 'planned';
    const render = planned ? input.renders(entry.classId) : null;
    const evaluation = evaluateEntry(entry, render, input.kit);
    const checks: DeliveryClassCheckV1[] = [mediaFitCheck(entry)];
    if (entry.outcome.kind === 'planned') {
      checks.push(typeDivergenceCheck(entry.outcome.geometryScaleBp, entry.outcome.typeScaleBp));
      const body = bodyTypeCheck(entry.outcome.spec, entry.deliverableClass);
      if (body) checks.push(body);
      checks.push(...safeAreaChecks(entry.outcome.spec, entry.deliverableClass, entry.geometry));
    }
    entries.push(Object.freeze({
      classId: entry.classId,
      label: entry.deliverableClass.label,
      medium: entry.deliverableClass.medium,
      intent: entry.deliverableClass.intent,
      format: input.format,
      colorProfile: DELIVERY_COLOR_PROFILE_CLAIM_V1,
      dpi: entry.deliverableClass.dpi,
      trimWidthUm: entry.deliverableClass.trimWidthUm,
      trimHeightUm: entry.deliverableClass.trimHeightUm,
      geometry: entry.geometry,
      specDigest: entry.outcome.kind === 'planned' ? entry.outcome.plan.specDigest : null,
      resolutionDigest: entry.outcome.kind === 'planned' ? entry.outcome.plan.resolutionDigest : null,
      brandKitDigest: entry.outcome.kind === 'planned' ? entry.outcome.spec.brandKitDigest : null,
      evidenceDigest: input.evidenceDigest,
      evaluation,
      classChecks: Object.freeze(checks),
      flags: entry.outcome.kind === 'planned' ? entry.outcome.flags : Object.freeze([]),
      droppedElementIds: entry.outcome.kind === 'planned' ? entry.outcome.droppedElementIds : Object.freeze([]),
      undeclaredElementIds: entry.outcome.kind === 'planned' ? entry.outcome.undeclaredElementIds : Object.freeze([]),
      refusalCode: entry.outcome.kind === 'refused' ? entry.outcome.code : null,
      refusalElementId: entry.outcome.kind === 'refused' ? entry.outcome.elementId : null,
      status: statusFor(evaluation, checks, planned),
    }));
  }
  const count = (status: DeliveryStatusV1) => entries.filter((entry) => entry.status === status).length;
  return Object.freeze({
    version: DELIVERY_MANIFEST_V1,
    kind: DELIVERY_MANIFEST_V1 as 'delivery-manifest-v1',
    sourceSpecDigest: input.plan.sourceSpecDigest,
    reflowDigest: input.plan.reflowDigest,
    colorProfile: DELIVERY_COLOR_PROFILE_CLAIM_V1,
    entries: Object.freeze(entries),
    passingCount: count('passing'),
    failingCount: count('failing'),
    unmeasuredCount: count('unmeasured'),
    refusedCount: count('refused'),
  });
}

/**
 * The deterministic text form, one line per deliverable, every number carrying
 * its unit. This is what a person reads and what a critique round is handed; a
 * summary that hid the failing entries would be the certificate this manifest
 * refuses to be.
 */
export function describeDeliveryManifestV1(manifest: DeliveryManifestV1): readonly string[] {
  const lines: string[] = [];
  for (const entry of manifest.entries) {
    const size = `${dimensionText(entry.geometry.mediaWidthPx, entry.geometry.mediaHeightPx, '')}px`
      + ` @${entry.dpi.toString()}dpi`
      + ` trim ${dimensionText((entry.trimWidthUm / 1_000).toFixed(1), (entry.trimHeightUm / 1_000).toFixed(1), '')}mm`
      + ` bleed ${entry.geometry.bleedPx.toString()}px`;
    const measured = entry.evaluation.kind === 'measured'
      ? `findings=${entry.evaluation.summary.findingCount.toString()}`
        + ` worst=${entry.evaluation.summary.worstSeverity}`
      // NOT `findings=none`: a reader skimming a column of lines reads "none" as
      // "nothing wrong", which is the exact confusion the `not-measured` variant
      // exists to prevent. The word has to say that nobody looked.
      : `findings=not-measured (${DELIVERY_UNMEASURED_LEGEND_V1[entry.evaluation.reason]})`;
    const failedChecks = entry.classChecks
      .filter((check) => severeEnoughToFail(check.severity))
      .map((check) => `${check.check}:${check.severity}=${check.observedBp.toString()}`);
    // A refused row must say WHY. Without this it reads `[refused] … findings=
    // not-measured` and stops — the reader learns that nothing was measured but
    // never that the design was, say, over the byte budget at this size and
    // which element pushed it there.
    const refusal = entry.refusalCode === null
      ? ''
      : ` refused=${entry.refusalCode}`
        + (entry.refusalElementId === null ? '' : ` element=${entry.refusalElementId}`);
    lines.push(
      `${entry.classId} [${entry.status}] ${size} ${entry.format} ${measured}${refusal}`
      + (failedChecks.length > 0 ? ` class-checks-failing=${failedChecks.join(',')}` : '')
      + (entry.flags.length > 0 ? ` flags=${entry.flags.join(',')}` : ''),
    );
  }
  return Object.freeze(lines);
}

/**
 * The findings a caller would get by measuring one already-rendered deliverable
 * without building a whole manifest — used by the Refine stage, which shows one
 * adaptation at a time. Shares `summariseDesignFindingsV1` with the manifest so
 * the two can never disagree about what "worst severity" means.
 */
export function summariseDeliveryFindingsV1(findings: readonly DesignFindingV1[]): DesignEvaluationSummaryV1 {
  return summariseDesignFindingsV1(findings, createDesignEvaluationRegistryV1().registered);
}
