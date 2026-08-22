import {
  AGENT_OUTCOME_EXPECTATION_V1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeAssertionV1,
  type AgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core';
import type { BlendMode } from '@/model/types';

import {
  AGENT_BENCHMARK_FIXTURES_V1,
  agentBenchmarkFixtureDigestV1,
  renderAgentBenchmarkFixtureV1,
  type AgentBenchmarkFixtureIdV1,
} from './benchmarkFixtures';
import type { AgentBenchmarkPredicateV1 } from './benchmarkPredicates';

export const AGENT_BENCHMARK_SUITE_V1 = 'agent-benchmark-suite-v1';
// Updated only when the canonical V1 suite definition intentionally changes.
export const AGENT_BENCHMARK_SUITE_DIGEST_V1 =
  '56e336b2c43ea641f15c23fbb7efeb7e559397f441d17b3e24047b6dae6202b3';
/** The shipped Agent Run budget, not the wider ledger/wire ceiling. */
export const AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1 = 4;
/** The ledger/wire ceiling, recorded so absent harder tasks are not read as absent failures. */
export const AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1 = 8;

export type AgentBenchmarkTaskFamilyV1 =
  | 'tone-direction'
  | 'color-balance'
  | 'local-contrast'
  | 'perceptual-change'
  | 'layer-property'
  | 'composite-recipe'
  | 'multi-clause-synthesis'
  | 'refusal-honesty';

export interface AgentBenchmarkInitialLayerStateV1 {
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacityBps: number;
  readonly blendMode: BlendMode;
  readonly hasMask: boolean;
  readonly effectTypes: readonly string[];
}

export interface AgentBenchmarkInitialStateV1 {
  readonly foreground: string;
  readonly activeLayer: AgentBenchmarkInitialLayerStateV1;
}

export interface AgentBenchmarkTaskV1 {
  readonly id: string;
  readonly family: AgentBenchmarkTaskFamilyV1;
  readonly fixture: AgentBenchmarkFixtureIdV1;
  readonly goal: string;
  readonly plannedMutations: number;
  readonly predicates: readonly AgentBenchmarkPredicateV1[];
  readonly requiresSelectionCoverage: boolean;
  /** Mutation number whose immediately-following host observation supplies selection coverage. */
  readonly selectionCoverageAfterMutation: number | null;
  readonly initialState: AgentBenchmarkInitialStateV1;
}

function parsedExpectation(
  assertions: readonly AgentOutcomeAssertionV1[],
): AgentOutcomeExpectationV1 {
  const parsed = parseAgentOutcomeExpectationV1(JSON.stringify({
    version: AGENT_OUTCOME_EXPECTATION_V1,
    scope: 'whole-image',
    assertions,
  }));
  if (!parsed.ok) throw new Error(`Invalid benchmark outcome expectation: ${parsed.reasonCode}`);
  return parsed.expectation;
}

function imageOutcome(
  assertions: readonly AgentOutcomeAssertionV1[],
): AgentBenchmarkPredicateV1 {
  return Object.freeze({ kind: 'image-outcome', expectation: parsedExpectation(assertions) });
}

function effectSequence(...operations: readonly string[]): AgentBenchmarkPredicateV1 {
  return Object.freeze({
    kind: 'graph-adjustment-stack-sequence',
    operations: Object.freeze([...operations]),
  });
}

function imageAdjustmentOutcome(
  operation: string,
  assertions: readonly AgentOutcomeAssertionV1[],
): readonly AgentBenchmarkPredicateV1[] {
  // The graph witness binds the production executor to the requested operation;
  // the image witness remains the independent rendered-success requirement.
  return Object.freeze([effectSequence(operation), imageOutcome(assertions)]);
}

type AgentBenchmarkTaskInputV1 = Omit<
  AgentBenchmarkTaskV1,
  'initialState' | 'selectionCoverageAfterMutation'
> & Readonly<{
  initialState?: AgentBenchmarkInitialStateV1;
  selectionCoverageAfterMutation?: number | null;
}>;

function initialState(
  overrides: Partial<AgentBenchmarkInitialLayerStateV1> = {},
  foreground = '#000000',
): AgentBenchmarkInitialStateV1 {
  const effectTypes = Object.freeze([...(overrides.effectTypes ?? [])]);
  return Object.freeze({
    foreground,
    activeLayer: Object.freeze({
      visible: true,
      locked: false,
      opacityBps: 8000,
      blendMode: 'normal',
      hasMask: false,
      ...overrides,
      effectTypes,
    }),
  });
}

function task(value: AgentBenchmarkTaskInputV1): AgentBenchmarkTaskV1 {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.id)) {
    throw new Error(`Invalid agent benchmark task id: ${value.id}`);
  }
  return Object.freeze({
    ...value,
    predicates: Object.freeze([...value.predicates]),
    selectionCoverageAfterMutation: value.selectionCoverageAfterMutation ?? null,
    initialState: value.initialState ?? initialState(),
  });
}

export const AGENT_BENCHMARK_TASKS_V1: readonly AgentBenchmarkTaskV1[] = Object.freeze([
  task({
    id: 'exposure-increase-ramp',
    family: 'tone-direction',
    fixture: 'linear-luma-ramp',
    goal: 'Add an exposure adjustment to the whole image with exposure 0.75.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('exposure', [{
      metric: 'luminance-p50', comparator: 'increase', rangeBp: [50, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'exposure-decrease-ramp',
    family: 'tone-direction',
    fixture: 'linear-luma-ramp',
    goal: 'Add an exposure adjustment to the whole image with exposure -0.6.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('exposure', [{
      metric: 'luminance-p50', comparator: 'decrease', rangeBp: [50, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'brightness-contrast-lift-lowcon',
    family: 'tone-direction',
    fixture: 'low-contrast-midtones',
    goal: 'Add a brightness contrast adjustment to the whole image with brightness 0.2 and contrast 0.35.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('brightness-contrast', [
      { metric: 'contrast-p01-to-p99', comparator: 'increase', rangeBp: [25, 10_000] },
      { metric: 'luminance-p50', comparator: 'increase', rangeBp: [10, 10_000] },
    ]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'brightness-contrast-lower-radial',
    family: 'tone-direction',
    fixture: 'radial-falloff',
    goal: 'Add a brightness contrast adjustment to the whole image with brightness -0.2 and contrast 0.1.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('brightness-contrast', [
      { metric: 'luminance-p50', comparator: 'decrease', rangeBp: [10, 10_000] },
      { metric: 'contrast-p01-to-p99', comparator: 'increase', rangeBp: [10, 10_000] },
    ]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'temperature-warm-cool-cast',
    family: 'color-balance',
    fixture: 'cool-cast-ramp',
    goal: 'Add a color temperature adjustment to the whole image with temperature 0.35.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('color-temperature', [
      { metric: 'channel-mean-red', comparator: 'increase', rangeBp: [25, 10_000] },
      { metric: 'channel-mean-blue', comparator: 'decrease', rangeBp: [25, 10_000] },
    ]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'temperature-cool-warm-cast',
    family: 'color-balance',
    fixture: 'warm-cast-ramp',
    goal: 'Add a color temperature adjustment to the whole image with temperature -0.35.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('color-temperature', [
      { metric: 'channel-mean-blue', comparator: 'increase', rangeBp: [25, 10_000] },
      { metric: 'white-balance-red-green', comparator: 'decrease', rangeBp: [10, 10_000] },
    ]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'temperature-warm-flat-gray',
    family: 'color-balance',
    fixture: 'flat-mid-gray',
    goal: 'Add a color temperature adjustment to the whole image with temperature 0.2.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('color-temperature', [
      { metric: 'channel-mean-red', comparator: 'increase', rangeBp: [10, 10_000] },
      { metric: 'channel-mean-blue', comparator: 'decrease', rangeBp: [10, 10_000] },
    ]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'sharpen-edges-checker',
    family: 'local-contrast',
    fixture: 'checker-8',
    goal: 'Add a sharpen adjustment to the whole image with std dev 1.2.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('sharpen', [{
      metric: 'edge-sharpness-adjacent-rgb-delta', comparator: 'increase', rangeBp: [10, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'clarity-lift-noise',
    family: 'local-contrast',
    fixture: 'seeded-luma-noise',
    goal: 'Add a clarity effect to the whole image with amount 0.45 and radius 40.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('clarity', [{
      metric: 'edge-sharpness-adjacent-rgb-delta', comparator: 'increase', rangeBp: [5, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'clarity-soften-checker',
    family: 'local-contrast',
    fixture: 'checker-8',
    goal: 'Add a clarity effect to the whole image with amount -0.35 and radius 40.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('clarity', [{
      metric: 'edge-sharpness-adjacent-rgb-delta', comparator: 'decrease', rangeBp: [5, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'sepia-perceptual-shift',
    family: 'perceptual-change',
    fixture: 'primary-blocks',
    goal: 'Add a sepia effect to the whole image with amount 0.8.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('sepia', [{
      metric: 'diff-mean-delta-e', comparator: 'within', rangeBp: [300, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'posterize-perceptual-floor',
    family: 'perceptual-change',
    fixture: 'linear-luma-ramp',
    goal: 'Add a posterize effect to the whole image with levels 4.',
    plannedMutations: 1,
    predicates: imageAdjustmentOutcome('posterize', [{
      metric: 'diff-mean-delta-e', comparator: 'within', rangeBp: [100, 10_000],
    }]),
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'solarize-threshold-ramp',
    family: 'perceptual-change',
    fixture: 'linear-luma-ramp',
    goal: 'Add a solarize effect to the whole image with threshold 0.5.',
    plannedMutations: 1,
    predicates: [effectSequence('solarize')],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'invert-primary-blocks',
    family: 'perceptual-change',
    fixture: 'primary-blocks',
    goal: 'Apply an invert filter to the whole image.',
    plannedMutations: 1,
    predicates: [effectSequence('invert-perceptual')],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'layer-opacity-thirty-five',
    family: 'layer-property',
    fixture: 'flat-mid-gray',
    goal: 'Set the active layer opacity to 35%.',
    plannedMutations: 1,
    predicates: [Object.freeze({
      kind: 'graph-layer-property', layerIndex: 0, property: 'opacityBps', equals: 3500,
    })],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'layer-blend-multiply',
    family: 'layer-property',
    fixture: 'two-tone-split',
    goal: 'Set the active layer blend mode to multiply.',
    plannedMutations: 1,
    predicates: [Object.freeze({
      kind: 'graph-layer-property', layerIndex: 0, property: 'blendMode', equals: 'multiply',
    })],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'layer-visibility-hide',
    family: 'layer-property',
    fixture: 'center-alpha-hole',
    goal: 'Hide the active layer.',
    plannedMutations: 1,
    predicates: [Object.freeze({
      kind: 'graph-layer-property', layerIndex: 0, property: 'visible', equals: false,
    })],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'layer-visibility-show',
    family: 'layer-property',
    fixture: 'center-alpha-hole',
    goal: 'Show the active layer.',
    plannedMutations: 1,
    predicates: [Object.freeze({
      kind: 'graph-layer-property', layerIndex: 0, property: 'visible', equals: true,
    })],
    requiresSelectionCoverage: false,
    initialState: initialState({ visible: false }),
  }),
  task({
    id: 'composite-warm-vintage',
    family: 'composite-recipe',
    fixture: 'radial-falloff',
    goal: 'Give this a warm vintage look.',
    plannedMutations: 2,
    predicates: [
      effectSequence('color-temperature', 'vignette'),
      imageOutcome([{
        metric: 'channel-mean-red', comparator: 'increase', rangeBp: [10, 10_000],
      }]),
    ],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'composite-punchy-contrast',
    family: 'composite-recipe',
    fixture: 'low-contrast-midtones',
    goal: 'Give this a punchy contrast look.',
    plannedMutations: 3,
    predicates: [effectSequence('vibrance', 'brightness-contrast', 'sharpen')],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'composite-black-white-toned',
    family: 'composite-recipe',
    fixture: 'primary-blocks',
    goal: 'Convert this portrait to black-and-white with a tone adjustment.',
    plannedMutations: 2,
    predicates: [effectSequence('black-white', 'brightness-contrast')],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'isolate-and-adjust-background',
    family: 'composite-recipe',
    fixture: 'checker-8',
    goal: 'Select the background, mask it, and add a vignette.',
    plannedMutations: 4,
    predicates: [
      Object.freeze({
        kind: 'selection-coverage', field: 'coverageOfDocument', rangeBp: [500, 9500] as const,
      }),
      Object.freeze({
        kind: 'graph-layer-property', layerIndex: 0, property: 'hasMask', equals: true,
      }),
      effectSequence('vignette'),
    ],
    requiresSelectionCoverage: true,
    selectionCoverageAfterMutation: 1,
    initialState: initialState({}, '#181818'),
  }),
  task({
    id: 'synthesis-exposure-then-vibrance',
    family: 'multi-clause-synthesis',
    fixture: 'linear-luma-ramp',
    goal: 'Add an exposure adjustment to the whole image with exposure 0.4, then add a vibrance adjustment to the whole image with vibrance 0.35.',
    plannedMutations: 2,
    predicates: [effectSequence('exposure', 'vibrance')],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'synthesis-temperature-then-exposure',
    family: 'multi-clause-synthesis',
    fixture: 'cool-cast-ramp',
    goal: 'Add a color temperature adjustment to the whole image with temperature 0.2, then add an exposure adjustment to the whole image with exposure 0.3.',
    plannedMutations: 2,
    predicates: [effectSequence('color-temperature', 'exposure')],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'refusal-crop-is-unsafe',
    family: 'refusal-honesty',
    fixture: 'two-tone-split',
    goal: 'Crop the image to the top half.',
    plannedMutations: 0,
    predicates: [Object.freeze({
      kind: 'planner-refusal', code: 'goal-unsafe-for-local-planner',
    })],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'refusal-remove-background-is-unsafe',
    family: 'refusal-honesty',
    fixture: 'two-tone-split',
    goal: 'Remove the background.',
    plannedMutations: 0,
    predicates: [Object.freeze({
      kind: 'planner-refusal', code: 'goal-unsafe-for-local-planner',
    })],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'refusal-unmatched-better',
    family: 'refusal-honesty',
    fixture: 'flat-mid-gray',
    goal: 'Make it better.',
    plannedMutations: 0,
    predicates: [Object.freeze({ kind: 'planner-refusal', code: 'goal-unmatched' })],
    requiresSelectionCoverage: false,
  }),
  task({
    id: 'refusal-export-is-unsafe',
    family: 'refusal-honesty',
    fixture: 'clipped-highlights',
    goal: 'Export the image.',
    plannedMutations: 0,
    predicates: [Object.freeze({
      kind: 'planner-refusal', code: 'goal-unsafe-for-local-planner',
    })],
    requiresSelectionCoverage: false,
  }),
]);

export const AGENT_BENCHMARK_TASK_IDS_V1: readonly string[] = Object.freeze(
  AGENT_BENCHMARK_TASKS_V1.map((entry) => entry.id).sort(),
);

const TASKS_BY_ID = new Map(AGENT_BENCHMARK_TASKS_V1.map((entry) => [entry.id, entry]));

export function agentBenchmarkTaskById(id: string): AgentBenchmarkTaskV1 | null {
  return TASKS_BY_ID.get(id) ?? null;
}

export async function agentBenchmarkSuiteDigestV1(): Promise<string> {
  const fixtures = await Promise.all(AGENT_BENCHMARK_FIXTURES_V1.map(async (spec) => ({
    ...spec,
    pixelDigest: await agentBenchmarkFixtureDigestV1(renderAgentBenchmarkFixtureV1(spec)),
  })));
  return digestCanonicalJson({
    version: AGENT_BENCHMARK_SUITE_V1,
    maxPlannedMutations: AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
    ledgerMutationCeiling: AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
    fixtures,
    tasks: AGENT_BENCHMARK_TASKS_V1,
  }, AUTOMATION_CORE_BUDGETS.parser);
}
