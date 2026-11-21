import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from './assignmentTypes';

export interface CreativeAssignmentOperationStageV1 {
  readonly regionId: string | null;
  readonly operations: CreativeAssignmentOperationV1[];
}

/** A stage applies one mask to consecutive edits of the same area. A later visit to that area needs a new stage. */
export function creativeAssignmentOperationStagesV1(graph: CreativeAssignmentGraphV1): CreativeAssignmentOperationStageV1[] {
  const stages: CreativeAssignmentOperationStageV1[] = [];
  for (const operation of graph.operations) {
    const regionId = operation.scope.kind === 'region' ? operation.scope.regionId : null;
    const previous = stages.at(-1);
    if (previous?.regionId === regionId) previous.operations.push(operation);
    else stages.push({ regionId, operations: [operation] });
  }
  return stages;
}

/** Whole-photo compounds can still use the ordinary raster effect stack. */
export function usesOrderedAdjustmentStagesV1(graph: CreativeAssignmentGraphV1): boolean {
  return graph.operationOrder === 'request' && graph.operations.some(operation => operation.scope.kind === 'region');
}
