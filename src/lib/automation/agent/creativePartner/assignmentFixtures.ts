/** Test-only detached fixtures. Production modules must not import this module. */
import type { CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
export function creativeAssignmentSourceFixtureV1(): CreativeAssignmentSourceV1 {
  return { documentId: 'document-1', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
    width: 9, height: 5, sourceDigest: 'a'.repeat(64), sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
}
export function creativeAssignmentRegionFixtureV1(): CreativeAssignmentRegionV1 {
  return { regionId: 'region-1', acceptanceId: 'acceptance-1', source: creativeAssignmentSourceFixtureV1(), referenceBranchId: 'branch-1', referenceFrameId: 'frame-1',
    width: 9, height: 5, mapping: 'identity-v1', maskGeneration: 1, maskDigest: 'a8:9x5:45:1:2', provenance: 'drawn', polarity: 'edit-inside' };
}
export function creativeAssignmentGraphFixtureV1(): CreativeAssignmentGraphV1 {
  return { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [
    { instanceId: 'global-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 },
    { instanceId: 'global-temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 180, tintPermille: 0 },
    { instanceId: 'region-temperature', scope: { kind: 'region', regionId: 'region-1' }, kind: 'temperature', temperaturePermille: -120, tintPermille: 0 },
  ], regions: [creativeAssignmentRegionFixtureV1()], protection: null };
}
export function creativeAssignmentBriefFixtureV1(): CreativeAssignmentBriefV1 {
  return { version: 'creative-assignment-v1', assignmentId: 'assignment-1', originalText: 'Warm the photo and cool this area', intentRevision: 1, involvement: 'collaborate', context: null,
    clauses: [{ clauseId: 'clause-1', wording: 'Warm the photo', required: true, acceptanceMethod: 'mechanical', operation: { kind: 'temperature', temperaturePermille: 180, tintPermille: 0 },
      scope: { kind: 'whole-photo' }, support: 'executable', assessment: 'unattempted', dependsOn: [], conflictsWith: [] }] };
}
export function creativeAssignmentAttemptFixtureV1(): CreativeAssignmentAttemptV1 {
  return { sessionId: 'session-1', assignmentId: 'assignment-1', intentRevision: 1, workEpoch: 1, attemptId: 'attempt-1', source: creativeAssignmentSourceFixtureV1(), parentBranchId: null, origin: 'local' };
}
