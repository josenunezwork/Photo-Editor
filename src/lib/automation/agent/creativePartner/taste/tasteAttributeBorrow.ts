import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { canonicalCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { replaceTasteCoordinateV1, tasteCoordinateV1, tasteCoordinateValueV1, type TasteAxisV1 } from './tasteExperiment';

export interface TasteAttributeSelectionV1 {
  readonly source: CreativeAssignmentDraftV1;
  readonly sourceInstanceId: string;
  readonly targetInstanceId: string;
}
export interface TasteAttributeProvenanceV1 {
  readonly property: TasteAxisV1;
  readonly sourceBranchId: string;
  readonly sourceGraphDigest: string;
  readonly sourceInstanceId: string;
}
/** Full immutable baseline graph is regenerated, never merged from rendered pixels or foreign effects. */
export function borrowTasteAttributesV1(baseInput: CreativeAssignmentDraftV1, selections: readonly TasteAttributeSelectionV1[]):
  Readonly<{ graph: CreativeAssignmentGraphV1; provenance: readonly TasteAttributeProvenanceV1[] }> | null {
  const base = parseCreativeAssignmentDraftV1(baseInput);
  if (!base || base.graph.protection !== null || selections.length < 1 || selections.length > 2) return null;
  let graph = base.graph;
  const provenance: TasteAttributeProvenanceV1[] = [];
  for (const selection of selections) {
    const source = parseCreativeAssignmentDraftV1(selection.source);
    if (!source || source.assignmentId !== base.assignmentId || source.sourceDigest !== base.sourceDigest) return null;
    const from = tasteCoordinateV1(source.graph, selection.sourceInstanceId);
    const target = tasteCoordinateV1(base.graph, selection.targetInstanceId);
    if (!from || !target || from.kind !== target.kind || from.instanceId !== target.instanceId
      || provenance.some(item => item.property === from.kind)) return null;
    // Branches must share every non-borrowable coordinate, node identity, scope and order.
    let normalized = source.graph;
    for (const operation of base.graph.operations) {
      const baseCoordinate = tasteCoordinateV1(base.graph, operation.instanceId);
      if (baseCoordinate) {
        const next = replaceTasteCoordinateV1(normalized, operation.instanceId, tasteCoordinateValueV1(baseCoordinate));
        if (!next) return null;
        normalized = next;
      }
    }
    if (canonicalCreativeAssignmentGraphV1(normalized) !== canonicalCreativeAssignmentGraphV1(base.graph)) return null;
    const next = replaceTasteCoordinateV1(graph, target.instanceId, tasteCoordinateValueV1(from));
    if (!next) return null;
    graph = next;
    provenance.push(Object.freeze({ property: from.kind, sourceBranchId: source.branchId,
      sourceGraphDigest: source.graphDigest, sourceInstanceId: from.instanceId }));
  }
  return Object.freeze({ graph, provenance: Object.freeze(provenance) });
}
