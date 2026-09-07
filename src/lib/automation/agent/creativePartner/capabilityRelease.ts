import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, CREATIVE_ASSIGNMENT_W1_OPERATIONS_V1 } from './treatmentMapping';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';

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
  readonly admission: 'existing-bounded-release' | 'pending-resource-qualification' | 'pending-native-and-resource-qualification';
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
    profileId: 'whole-photo-seven-v1', hostEnabled: false, strategy: 'raster-carrier-v1', sourceTiers: Object.freeze(['S2', 'S3'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, localOperations: Object.freeze([]),
    maximumRegionBindings: 0, maximumProtectedAppearances: 0, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: null,
    admission: 'pending-resource-qualification',
    nativeEvidence: Object.freeze({ boundary: 'factory', width: 9, height: 5, precisionModes, evidenceCommit: '9724339f', caseCount: 30 }),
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
  if (!parseCreativeAssignmentOperationValueV1(operation)) return 'unsupported';
  const profile = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1[input.profileId ?? 'w1-local-v1'];
  if (!profile || !profile.hostEnabled) return 'guided';
  if (source.sourceTier !== 'S0' || source.width * source.height > CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1.maximumPixels
    || graph.protection !== null || graph.regions.length > 1) return 'guided';
  if (operation.kind !== 'exposure' && operation.kind !== 'temperature' || operation.kind === 'temperature' && operation.tintPermille !== 0) return 'guided';
  if (scope.kind === 'region' && !graph.regions.some(region => region.regionId === scope.regionId && region.polarity === 'edit-inside')) return 'needs-target';
  return 'executable';
}
