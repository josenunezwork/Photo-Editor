import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { DemonstrationClassifiedV1 } from './demonstrationSpanClassifier';

export interface DemonstrationInterpretationV1 {
  readonly version: 'creative-demonstration-interpretation-v1';
  readonly example: DemonstrationClassifiedV1;
  readonly explanation: string;
  readonly application: 'reconcile-owned-absolute';
  /** Already present in the live manual result; it is never an additive recipe. */
  readonly manualResult: 'already-applied';
}

export function interpretDemonstrationV1(example: DemonstrationClassifiedV1, explanation: string): DemonstrationInterpretationV1 | null {
  if (typeof explanation !== 'string' || explanation.length > 2000) return null;
  return Object.freeze({ version: 'creative-demonstration-interpretation-v1', example,
    explanation: explanation.trim(), application: 'reconcile-owned-absolute', manualResult: 'already-applied' });
}

/**
 * Inert graph calculation only, after host-controlled fresh source reconciliation. Native
 * admission owns whether a manually edited role is still CP-owned. This cannot adopt nodes,
 * change the graph's immutable source, append an operation, render, or Keep anything.
 */
export function reconcileDemonstrationGraphV1(graphInput: CreativeAssignmentGraphV1, interpretation: DemonstrationInterpretationV1): CreativeAssignmentGraphV1 | null {
  const graph = parseCreativeAssignmentGraphV1(graphInput);
  if (!graph) return null;
  const { example } = interpretation;
  const matches = graph.operations.filter(operation => operation.instanceId === example.instanceId);
  const budget = { maxDepth: 5, maxNodes: 20, maxStringCodeUnits: 512, maxUtf8Bytes: 1024 };
  if (matches.length !== 1 || matches[0].kind !== example.after.kind
    || canonicalStableJson(matches[0].scope, budget) !== canonicalStableJson(example.scope, budget)) return null;
  return parseCreativeAssignmentGraphV1({ ...graph, operations: graph.operations.map(operation => operation.instanceId === example.instanceId
    ? { ...example.after, instanceId: operation.instanceId, scope: operation.scope } : operation) });
}
