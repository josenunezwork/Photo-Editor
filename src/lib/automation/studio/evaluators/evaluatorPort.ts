/**
 * Design evaluator port (DT0 of the Designer Team program).
 *
 * The Studio's problem today is that four of its five "evaluators" are
 * hard-coded `pass` and one is a 5% inset check, so its evidence pack proves
 * contracts and refusals but says nothing about the design. This port is the
 * contract DT3 fills: a pure, local function from (spec, render, brand facts) to
 * a list of **measured** findings.
 *
 * Two properties are load-bearing and must survive every later change:
 *
 * 1. **Findings are harness-computed and not model-writable.** They are the
 *    channel a council critique is judged on, so a model that could author them
 *    could grade its own homework (METR reward-hacking; see the Sighted Agent
 *    north star, principle 9). Nothing here parses provider input.
 * 2. **Findings address elements by stable id, never by prose or index**
 *    (Set-of-Marks; grounding is the top agent failure mode). `elementId` is the
 *    `DesignCandidateSpecV2` element id, or `null` for a whole-composition fact.
 *
 * Every number is an integer with a stated unit. `observedBp` is compared
 * against an optional `[targetLoBp, targetHiBp]` window so a consumer can render
 * a signed shortfall the same way ADR 0031 does for Agent Run outcomes.
 */
import type { DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';

export type DesignEvaluatorIdV1 =
  | 'contrast'
  | 'typography'
  | 'layout-alignment'
  | 'spacing-rhythm'
  | 'grid-conformance'
  | 'safe-area'
  | 'brand-palette'
  | 'hierarchy'
  | 'image-subject-conflict'
  | 'small-size-legibility'
  | 'colour-vision'
  | 'copy-fit';

export type DesignMetricIdV1 =
  // contrast
  | 'wcag-contrast-ratio' | 'apca-lightness-contrast' | 'min-text-contrast'
  // typography
  | 'rendered-line-count' | 'overflow-amount' | 'widow-word-count' | 'rag-depth'
  | 'body-size-on-min-edge' | 'measure-characters-per-line'
  // layout
  | 'edge-alignment-clusters' | 'unaligned-element-count' | 'gap-variance'
  | 'grid-column-conformance' | 'baseline-conformance'
  | 'safe-area-inset' | 'optical-balance-offset'
  // colour and brand
  | 'palette-delta-e' | 'off-palette-area' | 'colour-vision-delta'
  // hierarchy and imagery
  | 'hierarchy-size-ratio' | 'reading-order-inversions'
  | 'text-over-subject-area' | 'focal-crop-loss'
  // legibility at size
  | 'small-size-stroke-survival';

export type DesignMetricUnitV1 =
  | 'bp-ratio'
  | 'bp-fraction'
  | 'permille'
  | 'count'
  | 'delta-e-bp'
  | 'contrast-ratio-bp'
  | 'apca-lc-bp'
  | 'degrees';

export type DesignFindingSeverityV1 = 'pass' | 'advisory' | 'concern' | 'blocker';

export interface DesignFindingV1 {
  readonly evaluator: DesignEvaluatorIdV1;
  readonly metric: DesignMetricIdV1;
  /** A `DesignCandidateSpecV2` element id, or null for a whole-composition fact. */
  readonly elementId: string | null;
  readonly severity: DesignFindingSeverityV1;
  readonly observedBp: number;
  readonly targetLoBp: number | null;
  readonly targetHiBp: number | null;
  readonly unit: DesignMetricUnitV1;
}

/**
 * A bounded straight-sRGB sample of a rendered candidate. Evaluators read
 * pixels through this and nothing else, so they can never reach a document, a
 * compositor, or the network.
 */
export interface DesignRenderSampleV1 {
  readonly width: number;
  readonly height: number;
  /** Straight (un-premultiplied) sRGB bytes; length === width * height * 4. */
  readonly rgba: Uint8ClampedArray;
}

/**
 * The locally known brand facts an evaluator may compare against. Kept separate
 * from the spec because a spec references brand *slots*, and only the kit knows
 * what value a slot holds.
 */
export interface BrandKitFactsV1 {
  readonly colors: readonly string[];
  readonly fontFamilies: readonly string[];
}

export interface DesignEvaluatorInputV1 {
  readonly spec: DesignCandidateSpecV2;
  readonly render: DesignRenderSampleV1;
  readonly kit: BrandKitFactsV1 | null;
}

export type DesignEvaluatorV1 = (input: DesignEvaluatorInputV1) => readonly DesignFindingV1[];

export interface DesignEvaluatorRegistrationV1 {
  readonly id: DesignEvaluatorIdV1;
  readonly metrics: readonly DesignMetricIdV1[];
  readonly evaluate: DesignEvaluatorV1;
}

const EVALUATOR_IDS = [
  'contrast', 'typography', 'layout-alignment', 'spacing-rhythm', 'grid-conformance',
  'safe-area', 'brand-palette', 'hierarchy', 'image-subject-conflict',
  'small-size-legibility', 'colour-vision', 'copy-fit',
] as const;

const METRIC_IDS = [
  'wcag-contrast-ratio', 'apca-lightness-contrast', 'min-text-contrast',
  'rendered-line-count', 'overflow-amount', 'widow-word-count', 'rag-depth',
  'body-size-on-min-edge', 'measure-characters-per-line',
  'edge-alignment-clusters', 'unaligned-element-count', 'gap-variance',
  'grid-column-conformance', 'baseline-conformance',
  'safe-area-inset', 'optical-balance-offset',
  'palette-delta-e', 'off-palette-area', 'colour-vision-delta',
  'hierarchy-size-ratio', 'reading-order-inversions',
  'text-over-subject-area', 'focal-crop-loss',
  'small-size-stroke-survival',
] as const;

const METRIC_UNITS = [
  'bp-ratio', 'bp-fraction', 'permille', 'count',
  'delta-e-bp', 'contrast-ratio-bp', 'apca-lc-bp', 'degrees',
] as const;

const SEVERITIES = ['pass', 'advisory', 'concern', 'blocker'] as const;

export const DESIGN_EVALUATOR_IDS_V1: readonly DesignEvaluatorIdV1[] = Object.freeze([...EVALUATOR_IDS]);
export const DESIGN_METRIC_IDS_V1: readonly DesignMetricIdV1[] = Object.freeze([...METRIC_IDS]);
export const DESIGN_METRIC_UNITS_V1: readonly DesignMetricUnitV1[] = Object.freeze([...METRIC_UNITS]);
export const DESIGN_FINDING_SEVERITIES_V1: readonly DesignFindingSeverityV1[] = Object.freeze([...SEVERITIES]);

/**
 * The legend that ships with any model-facing rendering of these findings.
 * Stated once, here, so a consumer cannot invent its own units (D7 of the
 * Sighted Agent audit was exactly this defect for Agent Run's bp integers).
 */
export const DESIGN_METRIC_UNIT_LEGEND_V1: Readonly<Record<DesignMetricUnitV1, string>> = Object.freeze({
  'bp-ratio': 'basis points of a ratio; 10000 = 1.0',
  'bp-fraction': 'basis points of a fraction of the whole; 10000 = 100%',
  permille: 'permille of the canvas edge; 10000 = the full edge',
  count: 'a whole count, not scaled',
  'delta-e-bp': 'CIEDE2000 delta-E x 100; 100 = 1.0 delta-E',
  'contrast-ratio-bp': 'WCAG contrast ratio x 100; 450 = 4.5:1',
  'apca-lc-bp': 'APCA Lc x 100; 6000 = Lc 60',
  degrees: 'whole degrees, 0-359',
});

/**
 * The evaluator ids that still have no implementation, and why.
 *
 * DT0 shipped this as a full `Record<DesignEvaluatorIdV1, string>` because
 * nothing was implemented yet. DT3 narrowed it to an exact record over the ids
 * that are STILL pending.
 *
 * What that narrowing does and does not buy, stated precisely — an earlier
 * version of this comment claimed the compiler catches both directions, and it
 * does not:
 *
 *   - Deleting an entry here without registering the evaluator is caught by the
 *     COMPILER, because `DesignPendingEvaluatorIdV1` no longer covers the
 *     record's keys.
 *   - Registering an evaluator while leaving its excuse on the page compiles
 *     cleanly. Nothing types the registry against this table. It is caught at
 *     RUN TIME by the parity assertion in `designEvaluation.test.ts`, which
 *     requires `registry.pending` to equal this table's keys exactly.
 *
 * Both directions are covered; only one of them is covered by the type system.
 * Saying otherwise would leave a reader trusting a guarantee that is not there.
 */
export type DesignPendingEvaluatorIdV1 = 'typography' | 'copy-fit';

export const DESIGN_EVALUATOR_PENDING_REASONS_V1: Readonly<Record<DesignPendingEvaluatorIdV1, string>> = Object.freeze({
  typography: 'DT1 record: measured line boxes (line count, rag, widows) come from the V2 renderer;'
    + ' synthesising them from maxLines would be a guess wearing a number.',
  'copy-fit': 'DT1 record: overflow is a rendered state, not a spec field. The V2 renderer reports it'
    + ' as a measurable outcome instead of silently auto-fitting, and copy-fit reads that.',
});

export interface DesignEvaluatorRegistryV1 {
  /** Registered ids, in the canonical `DESIGN_EVALUATOR_IDS_V1` order. */
  readonly registered: readonly DesignEvaluatorIdV1[];
  /** Declared ids with no implementation, in canonical order. */
  readonly pending: readonly DesignEvaluatorIdV1[];
  readonly metricsFor: (id: DesignEvaluatorIdV1) => readonly DesignMetricIdV1[];
  /** Runs every registered evaluator and returns findings in canonical order. */
  readonly run: (input: DesignEvaluatorInputV1) => readonly DesignFindingV1[];
}

function rank(id: DesignEvaluatorIdV1): number { return EVALUATOR_IDS.indexOf(id); }

/**
 * Build a findings record with its bounds checked at construction. Evaluators
 * call this rather than object-literalling a finding, so an out-of-range number
 * fails where it is produced instead of surfacing as a nonsense metric later.
 */
export function createDesignFindingV1(finding: DesignFindingV1): DesignFindingV1 {
  const { evaluator, metric, elementId, severity, observedBp, targetLoBp, targetHiBp, unit } = finding;
  if (!EVALUATOR_IDS.includes(evaluator)) throw new TypeError('Unknown design evaluator id.');
  if (!METRIC_IDS.includes(metric)) throw new TypeError('Unknown design metric id.');
  if (!METRIC_UNITS.includes(unit)) throw new TypeError('Unknown design metric unit.');
  if (!SEVERITIES.includes(severity)) throw new TypeError('Unknown design finding severity.');
  if (elementId !== null && !/^[a-z][a-z0-9-]{0,23}$/u.test(elementId)) throw new TypeError('Invalid element id.');
  for (const value of [observedBp, targetLoBp, targetHiBp]) {
    if (value === null) continue;
    if (!Number.isSafeInteger(value) || value < -1_000_000 || value > 1_000_000) {
      throw new TypeError('Design finding numbers are bounded integers.');
    }
  }
  if (targetLoBp !== null && targetHiBp !== null && targetLoBp > targetHiBp) {
    throw new TypeError('Design finding target window is inverted.');
  }
  return Object.freeze({ evaluator, metric, elementId, severity, observedBp, targetLoBp, targetHiBp, unit });
}

/**
 * Fail-closed registry. A duplicate id throws rather than overwriting, an
 * unknown id throws, and an evaluator that declares a metric outside its own
 * declared list is caught at run time — the registry is the single place that
 * knows which evaluator may emit which metric.
 */
export function createDesignEvaluatorRegistryV1(
  registrations: readonly DesignEvaluatorRegistrationV1[],
): DesignEvaluatorRegistryV1 {
  const byId = new Map<DesignEvaluatorIdV1, DesignEvaluatorRegistrationV1>();
  for (const registration of registrations) {
    if (!EVALUATOR_IDS.includes(registration.id)) throw new TypeError('Unknown design evaluator id.');
    if (byId.has(registration.id)) throw new TypeError('Duplicate design evaluator registration.');
    for (const metric of registration.metrics) {
      if (!METRIC_IDS.includes(metric)) throw new TypeError('Unknown design metric id.');
    }
    byId.set(registration.id, registration);
  }
  const registered = Object.freeze([...byId.keys()].sort((a, b) => rank(a) - rank(b)));
  const pending = Object.freeze(EVALUATOR_IDS.filter((id) => !byId.has(id)));
  return Object.freeze({
    registered,
    pending,
    metricsFor: (id: DesignEvaluatorIdV1) => Object.freeze([...(byId.get(id)?.metrics ?? [])]),
    run: (input: DesignEvaluatorInputV1) => {
      const findings: DesignFindingV1[] = [];
      for (const id of registered) {
        const registration = byId.get(id);
        if (!registration) continue;
        const declared = new Set(registration.metrics);
        for (const finding of registration.evaluate(input)) {
          if (finding.evaluator !== id) throw new TypeError('Evaluator emitted a finding under another id.');
          if (!declared.has(finding.metric)) throw new TypeError('Evaluator emitted an undeclared metric.');
          findings.push(finding);
        }
      }
      return Object.freeze(findings);
    },
  });
}

// The registry of shipped implementations lives in `./designEvaluation`, not
// here. This module is the contract the other Designer Team lanes import; the
// implementations import it back, and holding the array here would close that
// loop into a module-evaluation cycle whose failure mode is a silently
// `undefined` registry rather than a build error.
