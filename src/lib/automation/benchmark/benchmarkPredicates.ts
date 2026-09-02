import { deltaE2000Srgb8 } from '@/lib/automation/agent/agentColorDifference';
import {
  AGENT_CHECKPOINT_DIFF_SAMPLER_V1,
  AgentCheckpointDiffBaselineStoreV1,
  type AgentCheckpointDiffCaptureV1,
} from '@/lib/automation/agent/agentCheckpointDiff';
import {
  AGENT_LAYER_BLEND_MODE_IDS,
  MAX_AGENT_DOCUMENT_GRAPH_LAYERS,
  type AgentDocumentGraphV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import type {
  AgentImageInspectionPixels,
  AgentImageInspectionV1,
  AgentSelectionCoverageInputV1,
} from '@/lib/automation/agent/agentImageInspection';
import {
  AGENT_LOCAL_PLANNER_REFUSAL_CODES,
  type AgentLocalPlannerRefusalCodeV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import {
  AGENT_OUTCOME_METRICS,
  evaluateAgentOutcomeExpectationV1,
  parseAgentOutcomeExpectationV1,
  type AgentOutcomeExpectationV1,
  type AgentOutcomeVerdictV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { BlendMode } from '@/model/types';

import { agentBenchmarkFixtureDigestV1 } from './benchmarkFixtures';

export const AGENT_BENCHMARK_PREDICATE_V1 = 'agent-benchmark-predicate-v1';

export type AgentBenchmarkPredicateV1 =
  | Readonly<{ kind: 'image-outcome'; expectation: AgentOutcomeExpectationV1 }>
  | Readonly<{
      kind: 'graph-layer-property';
      layerIndex: number;
      property: 'opacityBps' | 'visible' | 'blendMode' | 'hasMask';
      equals: number | boolean | BlendMode;
    }>
  | Readonly<{
      kind: 'graph-adjustment-stack-sequence';
      operations: readonly string[];
    }>
  | Readonly<{ kind: 'graph-layer-count'; equals: number }>
  | Readonly<{
      kind: 'selection-coverage';
      field: 'coverageOfBounds' | 'coverageOfDocument';
      rangeBp: readonly [number, number];
    }>
  | Readonly<{ kind: 'planner-refusal'; code: AgentLocalPlannerRefusalCodeV1 }>;

export interface AgentBenchmarkEvidenceV1 {
  readonly beforeInspection: AgentImageInspectionV1 | null;
  readonly afterInspection: AgentImageInspectionV1 | null;
  readonly diff: AgentCheckpointDiffResultV1 | null;
  readonly graph: AgentDocumentGraphV1 | null;
  readonly coverage: AgentSelectionCoverageInputV1 | null;
  readonly refusalCode: AgentLocalPlannerRefusalCodeV1 | null;
  readonly observedMutations: number;
}

export type AgentBenchmarkPredicateCodeV1 =
  | 'predicate-pass'
  | 'predicate-fail'
  | 'predicate-unverifiable'
  | 'evidence-missing'
  | 'predicate-malformed';

export interface AgentBenchmarkPredicateResultV1 {
  readonly verdict: AgentOutcomeVerdictV1;
  readonly code: AgentBenchmarkPredicateCodeV1;
}

const PASS = Object.freeze({ verdict: 'pass', code: 'predicate-pass' } as const);
const FAIL = Object.freeze({ verdict: 'fail', code: 'predicate-fail' } as const);
const MISSING = Object.freeze({ verdict: 'unverifiable', code: 'evidence-missing' } as const);
const UNVERIFIABLE = Object.freeze({ verdict: 'unverifiable', code: 'predicate-unverifiable' } as const);
const MALFORMED = Object.freeze({ verdict: 'unverifiable', code: 'predicate-malformed' } as const);

function resultForVerdict(verdict: AgentOutcomeVerdictV1): AgentBenchmarkPredicateResultV1 {
  return verdict === 'pass' ? PASS : verdict === 'fail' ? FAIL : UNVERIFIABLE;
}

function validIndex(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value < MAX_AGENT_DOCUMENT_GRAPH_LAYERS;
}

function validBp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= 10_000;
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function adjustmentStackOperations(graph: AgentDocumentGraphV1): readonly string[] | null {
  const operations: string[] = [];
  for (let index = 0; index < graph.layers.length; index += 1) {
    const layer = graph.layers[index]!;
    // These task fixtures declare no pre-existing layer effects. A layer-target
    // mutation is therefore a wrong target, not an ignorable side effect.
    if (layer.type !== 'adjustment') {
      if (layer.effectTypes.length !== 0) return null;
      continue;
    }
    // Both document-target production executors append one root, backdrop-scoped
    // adjustment layer containing exactly one effect. Refuse to flatten a
    // different graph shape into an accidentally passing sequence.
    if (layer.parentHandle !== null
      || layer.adjustmentScope !== 'backdrop'
      || layer.effectTypes.length !== 1) return null;
    operations.push(layer.effectTypes[0]!);
  }
  return operations;
}

function imageOutcomeResult(
  predicate: Extract<AgentBenchmarkPredicateV1, { kind: 'image-outcome' }>,
  evidence: AgentBenchmarkEvidenceV1,
): AgentBenchmarkPredicateResultV1 {
  let serialized: string;
  try {
    serialized = JSON.stringify(predicate.expectation);
  } catch {
    return MALFORMED;
  }
  const parsed = parseAgentOutcomeExpectationV1(serialized);
  if (!parsed.ok) return MALFORMED;

  let needsInspection = false;
  let needsDiff = false;
  for (const assertion of parsed.expectation.assertions) {
    if (AGENT_OUTCOME_METRICS[assertion.metric].source === 'inspection') needsInspection = true;
    else needsDiff = true;
  }
  if ((needsInspection && (!evidence.beforeInspection || !evidence.afterInspection))
    || (needsDiff && !evidence.diff)) return MISSING;

  const evaluation = evaluateAgentOutcomeExpectationV1(
    evidence.beforeInspection,
    evidence.afterInspection,
    evidence.diff,
    parsed.expectation,
  );
  return resultForVerdict(evaluation.verdict);
}

export function evaluateAgentBenchmarkPredicateV1(
  predicate: AgentBenchmarkPredicateV1,
  evidence: AgentBenchmarkEvidenceV1,
): AgentBenchmarkPredicateResultV1 {
  if (!predicate || typeof predicate !== 'object' || typeof predicate.kind !== 'string') return MALFORMED;
  if (predicate.kind === 'image-outcome') return imageOutcomeResult(predicate, evidence);

  if (predicate.kind === 'graph-layer-property') {
    if (!validIndex(predicate.layerIndex)
      || !['opacityBps', 'visible', 'blendMode', 'hasMask'].includes(predicate.property)) return MALFORMED;
    if (predicate.property === 'opacityBps' && (typeof predicate.equals !== 'number' || !validBp(predicate.equals))) return MALFORMED;
    if ((predicate.property === 'visible' || predicate.property === 'hasMask')
      && typeof predicate.equals !== 'boolean') return MALFORMED;
    if (predicate.property === 'blendMode'
      && (typeof predicate.equals !== 'string' || !AGENT_LAYER_BLEND_MODE_IDS.includes(predicate.equals as BlendMode))) return MALFORMED;
    if (!evidence.graph) return MISSING;
    const layer = evidence.graph.layers[predicate.layerIndex];
    return layer && layer[predicate.property] === predicate.equals ? PASS : FAIL;
  }

  if (predicate.kind === 'graph-adjustment-stack-sequence') {
    if (!Array.isArray(predicate.operations)
      || predicate.operations.length > MAX_AGENT_DOCUMENT_GRAPH_LAYERS) return MALFORMED;
    for (let index = 0; index < predicate.operations.length; index += 1) {
      if (!Object.prototype.hasOwnProperty.call(predicate.operations, index)
        || typeof predicate.operations[index] !== 'string'
        || predicate.operations[index]!.length < 1) return MALFORMED;
    }
    if (!evidence.graph) return MISSING;
    const operations = adjustmentStackOperations(evidence.graph);
    return operations && sameStrings(operations, predicate.operations) ? PASS : FAIL;
  }

  if (predicate.kind === 'graph-layer-count') {
    if (!Number.isSafeInteger(predicate.equals) || predicate.equals < 0
      || predicate.equals > MAX_AGENT_DOCUMENT_GRAPH_LAYERS) return MALFORMED;
    if (!evidence.graph) return MISSING;
    return evidence.graph.layers.length === predicate.equals ? PASS : FAIL;
  }

  if (predicate.kind === 'selection-coverage') {
    if (!Array.isArray(predicate.rangeBp) || predicate.rangeBp.length !== 2
      || !Object.prototype.hasOwnProperty.call(predicate.rangeBp, 0)
      || !Object.prototype.hasOwnProperty.call(predicate.rangeBp, 1)) return MALFORMED;
    const [minimum, maximum] = predicate.rangeBp;
    if (!['coverageOfBounds', 'coverageOfDocument'].includes(predicate.field)
      || !validBp(minimum) || !validBp(maximum) || minimum > maximum) return MALFORMED;
    if (!evidence.coverage) return MISSING;
    const observed = predicate.field === 'coverageOfBounds'
      ? evidence.coverage.coverageOfBoundsBp
      : evidence.coverage.coverageOfDocumentBp;
    if (!validBp(observed)) return UNVERIFIABLE;
    return observed >= minimum && observed <= maximum ? PASS : FAIL;
  }

  if (predicate.kind === 'planner-refusal') {
    if (!AGENT_LOCAL_PLANNER_REFUSAL_CODES.includes(predicate.code)) return MALFORMED;
    if (!evidence.refusalCode) return MISSING;
    return evidence.refusalCode === predicate.code ? PASS : FAIL;
  }

  return MALFORMED;
}

export async function diffAgentBenchmarkFixturesV1(
  before: AgentImageInspectionPixels,
  after: AgentImageInspectionPixels,
): Promise<AgentCheckpointDiffResultV1 | null> {
  if (before.width !== after.width || before.height !== after.height) return null;
  const documentKey = Object.freeze(Object.create(null) as Record<PropertyKey, never>);
  const store = new AgentCheckpointDiffBaselineStoreV1(deltaE2000Srgb8);
  const beforeDigest = await agentBenchmarkFixtureDigestV1(before);
  const afterDigest = await agentBenchmarkFixtureDigestV1(after);
  const capture = (
    pixels: AgentImageInspectionPixels,
    revision: number,
    previewDigest: string,
  ): AgentCheckpointDiffCaptureV1 => ({
    document: documentKey,
    documentId: 'benchmark-fixture',
    revision,
    previewDigest,
    samplerVersion: AGENT_CHECKPOINT_DIFF_SAMPLER_V1,
    scope: 'document',
    documentWidth: pixels.width,
    documentHeight: pixels.height,
    pixels,
  });
  if (!store.capture(capture(before, 1, beforeDigest))) return null;
  return store.diff(capture(after, 2, afterDigest));
}
