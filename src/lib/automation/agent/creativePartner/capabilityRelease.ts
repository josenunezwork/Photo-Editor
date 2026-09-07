import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1 } from './treatmentMapping';
import { parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1, parseCreativeAssignmentSourceV1 } from './assignmentValidation';

export type CreativeAssignmentReleaseProfileIdV1 = 'w1-local-v1' | 'whole-photo-seven-v1' | 'masked-pointwise-v1';
export interface CreativeAssignmentReleaseProfileV1 {
  readonly profileId: CreativeAssignmentReleaseProfileIdV1;
  readonly hostEnabled: boolean;
  readonly strategy: 'raster-carrier-v1' | 'masked-adjustment-v1';
  readonly sourceTiers: readonly CreativeAssignmentSourceV1['sourceTier'][];
  readonly wholePhotoOperations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly localOperations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly maximumRegionBindings: number;
  readonly maximumProtectedAppearances: number;
  /** A policy ceiling is not an empirical size/performance qualification. */
  readonly maximumPolicyPixels: number;
  readonly resourceQualifiedPixels: number | null;
  readonly admission: 'existing-bounded-release' | 'native-and-resource-qualified' | 'pending-resource-qualification' | 'pending-native-and-resource-qualification';
  readonly nativeEvidence: Readonly<{
    boundary: 'factory' | 'compositor-core';
    width: number;
    height: number;
    precisionModes: readonly ('rgba16f' | 'rgba8')[];
    evidenceCommit: string;
    caseCount: number;
  }>;
}

const precisionModes = Object.freeze(['rgba16f', 'rgba8'] as const);
/** Reviewed program checkpoints, not runtime tickets and not model-selectable authority. */
export const CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1: Readonly<Record<CreativeAssignmentReleaseProfileIdV1, CreativeAssignmentReleaseProfileV1>> = Object.freeze({
  'w1-local-v1': Object.freeze({
    profileId: 'w1-local-v1', hostEnabled: true, strategy: 'raster-carrier-v1', sourceTiers: Object.freeze(['S0'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1, localOperations: CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1,
    maximumRegionBindings: 1, maximumProtectedAppearances: 0, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: null,
    admission: 'existing-bounded-release',
    nativeEvidence: Object.freeze({ boundary: 'factory', width: 9, height: 5, precisionModes, evidenceCommit: '1d81bac5', caseCount: 2 }),
  }),
  'whole-photo-seven-v1': Object.freeze({
    profileId: 'whole-photo-seven-v1', hostEnabled: true, strategy: 'raster-carrier-v1', sourceTiers: Object.freeze(['S0', 'S2', 'S3'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, localOperations: Object.freeze([]),
    maximumRegionBindings: 0, maximumProtectedAppearances: 0, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: 3_000_000,
    admission: 'native-and-resource-qualified',
    nativeEvidence: Object.freeze({ boundary: 'factory', width: 2000, height: 1500, precisionModes, evidenceCommit: '7da9302a', caseCount: 6 }),
  }),
  'masked-pointwise-v1': Object.freeze({
    profileId: 'masked-pointwise-v1', hostEnabled: false, strategy: 'masked-adjustment-v1', sourceTiers: Object.freeze(['S0', 'S2', 'S3'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, localOperations: CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1,
    maximumRegionBindings: 3, maximumProtectedAppearances: 1, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: null,
    admission: 'pending-native-and-resource-qualification',
    nativeEvidence: Object.freeze({ boundary: 'compositor-core', width: 9, height: 5, precisionModes, evidenceCommit: 'f0763c32', caseCount: 24 }),
  }),
});

/** Exact stage metadata for the host. Selecting a pending profile cannot enable execution. */
export function creativeAssignmentReleaseProfileV1(profileId: CreativeAssignmentReleaseProfileIdV1): CreativeAssignmentReleaseProfileV1 {
  return CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1[profileId];
}

/** The finite release matrix chooses capabilities; native currentness/resources remain private. */
export function creativeAssignmentDefaultReleaseProfileV1(graph: CreativeAssignmentGraphV1): CreativeAssignmentReleaseProfileIdV1 {
  return graph.regions.length === 0 && graph.protection === null ? 'whole-photo-seven-v1' : 'w1-local-v1';
}

/** Compiler availability is separate from the native adapter's resource/pixel proof. */
export const CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1 = Object.freeze({
  version: 'creative-assignment-capabilities-w1' as const,
  profileId: 'w1-local-v1' as const,
  operations: CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1,
  sourceTiers: Object.freeze(['S0'] as const),
  maximumPixels: 3_000_000,
  maximumEditRegions: 1,
  protection: false,
  nativeProofRequired: true,
});

export function creativeAssignmentOperationSupportV1(input: Readonly<{
  operation: CreativeAssignmentOperationValueV1;
  source: CreativeAssignmentSourceV1;
  graph: CreativeAssignmentGraphV1;
  scope: CreativeAssignmentScopeV1;
  /** Trusted host selection only. Pending profiles still return guided support. */
  profileId?: CreativeAssignmentReleaseProfileIdV1;
}>): CreativeAssignmentSupportV1 {
  const { operation, source, graph, scope } = input;
  if (!parseCreativeAssignmentOperationValueV1(operation) || !parseCreativeAssignmentSourceV1(source) || !parseCreativeAssignmentGraphV1(graph)) return 'unsupported';
  const profile = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1[input.profileId ?? creativeAssignmentDefaultReleaseProfileV1(input.graph)];
  if (!profile || !profile.hostEnabled) return 'guided';
  if (profile.admission !== 'existing-bounded-release' && profile.resourceQualifiedPixels === null) return 'guided';
  const maximumPixels = Math.min(profile.maximumPolicyPixels, profile.resourceQualifiedPixels ?? profile.maximumPolicyPixels);
  if (!profile.sourceTiers.includes(source.sourceTier) || source.width * source.height > maximumPixels
    || (graph.protection === null ? 0 : 1) > profile.maximumProtectedAppearances || graph.regions.length > profile.maximumRegionBindings) return 'guided';
  const operations = scope.kind === 'whole-photo' ? profile.wholePhotoOperations : profile.localOperations;
  if (!operations.includes(operation.kind) || operation.kind === 'temperature' && operation.tintPermille !== 0 && (scope.kind === 'region' || profile.profileId === 'w1-local-v1')) return 'guided';
  if (scope.kind === 'region' && !graph.regions.some(region => region.regionId === scope.regionId && region.polarity === 'edit-inside')) return 'needs-target';
  return 'executable';
}

/** Complete-graph preflight for the private host. It is not a resource or preservation witness. */
export function creativeAssignmentGraphSupportV1(input: Readonly<{
  graph: CreativeAssignmentGraphV1;
  source: CreativeAssignmentSourceV1;
  profileId?: CreativeAssignmentReleaseProfileIdV1;
}>): Readonly<{ support: CreativeAssignmentSupportV1; profileId: CreativeAssignmentReleaseProfileIdV1; nativeProofRequired: true }> {
  const graph = parseCreativeAssignmentGraphV1(input.graph), source = parseCreativeAssignmentSourceV1(input.source);
  const profileId = input.profileId ?? (graph ? creativeAssignmentDefaultReleaseProfileV1(graph) : 'w1-local-v1');
  if (!graph || !source) return { support: 'unsupported', profileId, nativeProofRequired: true };
  // Even an empty graph must meet the source, region, protection and profile envelope.
  const probe = creativeAssignmentOperationSupportV1({ operation: { kind: 'exposure', exposureMilliEv: 0 }, scope: { kind: 'whole-photo' }, graph, source, profileId });
  if (probe !== 'executable') return { support: probe, profileId, nativeProofRequired: true };
  for (const operation of graph.operations) {
    const { instanceId: _instance, scope, ...value } = operation;
    const support = creativeAssignmentOperationSupportV1({ operation: value, scope, graph, source, profileId });
    if (support !== 'executable') return { support, profileId, nativeProofRequired: true };
  }
  return { support: 'executable', profileId, nativeProofRequired: true };
}
