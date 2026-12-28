import { subjectBackgroundCapabilityAdmitsV1, type SubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import type { CreativeAssignmentNativeStrategyV1 } from './assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { isAdmittedCreativeAssignmentProgramV1, type CreativeAssignmentLayerProgramV1 } from './assignmentProgram';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1, CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1 } from './treatmentMapping';
import { parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1, parseCreativeAssignmentSourceV1, CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 } from './assignmentValidation';

export type CreativeAssignmentReleaseProfileIdV1 = 'w1-local-v1' | 'whole-photo-seven-v1' | 'masked-pointwise-v1';

/**
 * The model-origin release envelope keeps one rule: no 24 MP support claim without maximum dimension,
 * current session/history, op family and backend. A source tier listed here is admitted above
 * `resourceQualifiedPixels`, and ONLY for the dimensions, operations and backends named here — the
 * streamed whole-photo proof is what makes it affordable, and it is the only path whose retention does
 * not scale with the source. Spatial operations are deliberately absent: they are qualified at 3 MP
 * and nothing above it has been measured for their halo/seam behaviour.
 */
export interface CreativeAssignmentStreamedTierQualificationV1 {
  readonly sourceTiers: readonly CreativeAssignmentSourceV1['sourceTier'][];
  readonly qualifiedPixels: number;
  /** Both source edges must fit; a 12 MP panorama is not a qualified 12 MP photo. */
  readonly maximumDimension: number;
  readonly operations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly precisionModes: readonly ('rgba16f' | 'rgba8')[];
  /** Observations on one declared configuration, never a universal performance promise. */
  readonly observedOn: string;
  readonly evidence: string;
  /**
   * False while a gate OUTSIDE the streamed proof still refuses the tier, with `blockedBy` naming each
   * one. The registry must never advertise what the runtime refuses, so this stays false until every
   * named gate has landed AND the tier has been re-proved live on the unpatched tree. It is now the
   * single switch: the owned-graph compiler, the private canvas host and the UI suggestions all read
   * the tier through this registry, so setting it false again refuses the tier everywhere at once.
   */
  readonly hostAdmitted: boolean;
  readonly blockedBy: readonly string[];
}

/**
 * The tier's own envelope — exactly what its receipts bought, never what the profile merely allows.
 * Exported so the envelope can be exercised in both directions without mutating the frozen registry.
 */
export function creativeAssignmentStreamedTierAdmitsV1(
  qualification: CreativeAssignmentStreamedTierQualificationV1 | null,
  /** Only the three fields the envelope actually reads, so the pure compiler need not invent a
   *  digest, revision or generation it does not have to ask whether a shape is inside the tier. */
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'sourceTier' | 'width' | 'height'>>,
  scope: CreativeAssignmentScopeV1,
): boolean {
  return qualification !== null && qualification.hostAdmitted && scope.kind === 'whole-photo'
    && qualification.sourceTiers.includes(source.sourceTier)
    && source.width * source.height <= qualification.qualifiedPixels
    && Math.max(source.width, source.height) <= qualification.maximumDimension;
}

export interface CreativeAssignmentReleaseProfileV1 {
  readonly profileId: CreativeAssignmentReleaseProfileIdV1;
  readonly hostEnabled: boolean;
  /** The native shape this row compiles to. Every host-enabled, qualified row must name the same
   *  one: the private host builds a single native shape per session and reads it from here. */
  readonly strategy: CreativeAssignmentNativeStrategyV1;
  readonly sourceTiers: readonly CreativeAssignmentSourceV1['sourceTier'][];
  readonly wholePhotoOperations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly localOperations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly maximumRegionBindings: number;
  readonly maximumProtectedAppearances: number;
  /** Model-origin policy ceiling; local native previews use the device rendering envelope. */
  readonly maximumPolicyPixels: number;
  readonly resourceQualifiedPixels: number | null;
  /** Null until a tier's complete per-tier receipts exist on both backends. */
  readonly streamedTierQualification: CreativeAssignmentStreamedTierQualificationV1 | null;
  readonly admission: 'existing-bounded-release' | 'native-and-resource-qualified' | 'pending-resource-qualification' | 'pending-native-and-resource-qualification';
  readonly nativeEvidence: Readonly<{
    boundary: 'factory' | 'compositor-core';
    width: number;
    height: number;
    precisionModes: readonly ('rgba16f' | 'rgba8')[];
    evidenceCommit: string;
    caseCount: number;
  }>;
  /** S4's immutable layered baseline has its own native publication evidence. */
  readonly layeredEvidence?: CreativeAssignmentReleaseProfileV1['nativeEvidence'];
}

const precisionModes = Object.freeze(['rgba16f', 'rgba8'] as const);
/**
 * Only the original pointwise operations inherit the measured streamed envelope. Finishing effects
 * require their own large-photo qualification even when their shader is pointwise.
 */
const CREATIVE_ASSIGNMENT_SPATIAL_OPERATIONS_V1 = Object.freeze(['clarity', 'gaussian-blur', 'sharpen'] as const);
/**
 * A background colour fill and a measured subject recolour are only ever admitted on a private
 * subject/background region, never on the whole photo; a pixelation only ever on a marked area.
 */
const CREATIVE_ASSIGNMENT_WHOLE_PHOTO_OPERATIONS_V1: readonly CreativeAssignmentOperationValueV1['kind'][] =
  Object.freeze(CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.filter(kind => kind !== 'color-fill' && kind !== 'recolor' && kind !== 'pixelate'));
export const CREATIVE_ASSIGNMENT_LOCAL_DEVICE_OPERATIONS_V1: readonly CreativeAssignmentOperationValueV1['kind'][] =
  Object.freeze([...CREATIVE_ASSIGNMENT_WHOLE_PHOTO_OPERATIONS_V1, 'crop', 'straighten', 'denoise', 'frame-subject', 'floor-shadow', 'mark-removal']);
export const CREATIVE_ASSIGNMENT_POINTWISE_OPERATIONS_V1: readonly CreativeAssignmentOperationValueV1['kind'][] =
  Object.freeze(CREATIVE_ASSIGNMENT_WHOLE_PHOTO_OPERATIONS_V1.filter(kind =>
    Object.hasOwn(CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1, kind) && !(CREATIVE_ASSIGNMENT_SPATIAL_OPERATIONS_V1 as readonly string[]).includes(kind)));

/**
 * S1 tier two. Receipts: `experiments/cp10/native-product-report.md` § "S1 tier two — 24 MP", from
 * the CP10 product harness running the real adapter, Compositor and History at 4000x3000 and then
 * 6000x4000 on both backends.
 *
 * `maximumDimension` is 6000 because that is the widest edge measured, not the widest edge the GPU
 * would accept: a 24 MP source shaped 12000x2000 has no receipt and is outside the envelope.
 */
const CREATIVE_ASSIGNMENT_S1_QUALIFICATION_V1: CreativeAssignmentStreamedTierQualificationV1 = Object.freeze({
  sourceTiers: Object.freeze(['S1'] as const),
  qualifiedPixels: 24_000_000,
  maximumDimension: 6000,
  operations: CREATIVE_ASSIGNMENT_POINTWISE_OPERATIONS_V1,
  precisionModes,
  observedOn: 'Apple M5 Pro, ANGLE Metal Renderer, Chromium (Playwright)',
  evidence: 'experiments/cp10/native-product-report.md#s1-tier-two-24-mp',
  /**
   * Live since 2026-09-07. The compiler gate named here previously is gone: `ownedGraphCompiler.ts`
   * reads this envelope instead of its old `3_000_000` literal, and `regionalCorrectionAdmission.ts`
   * splits its source-pixel bound per path so the pristine shape is recognised above 3 MP. The tier
   * was then re-proved on the unpatched tree at 4000x3000 and 6000x4000 on both backends — two Keeps,
   * two Undo, two Redo, both cancellations refused, twenty cycles, and the whole refusal matrix —
   * before this flag moved. Receipts: `experiments/cp10/native-product-report.md` § "Live on the
   * unpatched tree".
   */
  hostAdmitted: true,
  blockedBy: Object.freeze([] as const),
});
/** Reviewed program checkpoints, not runtime tickets and not model-selectable authority. */
export const CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1: Readonly<Record<CreativeAssignmentReleaseProfileIdV1, CreativeAssignmentReleaseProfileV1>> = Object.freeze({
  /**
   * The pre-existing W1 release: one reviewed area, no protection. It kept its own envelope but not
   * its own native shape — since the masked row was promoted every region graph, this one included,
   * has compiled to the masked adjustment shape, and the raster carrier it used to name is retired
   * (R90). The row still declares the strategy because the private host reads it from here.
   */
  'w1-local-v1': Object.freeze({
    profileId: 'w1-local-v1', hostEnabled: true, strategy: 'masked-adjustment-v1', sourceTiers: Object.freeze(['S0'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1, localOperations: CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1,
    maximumRegionBindings: 1, maximumProtectedAppearances: 0, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: null,
    streamedTierQualification: null, admission: 'existing-bounded-release',
    nativeEvidence: Object.freeze({ boundary: 'factory', width: 9, height: 5, precisionModes, evidenceCommit: '1d81bac5', caseCount: 2 }),
  }),
  'whole-photo-seven-v1': Object.freeze({
    profileId: 'whole-photo-seven-v1', hostEnabled: true, strategy: 'masked-adjustment-v1', sourceTiers: Object.freeze(['S0', 'S1', 'S2', 'S3', 'S4'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_WHOLE_PHOTO_OPERATIONS_V1, localOperations: Object.freeze([]),
    maximumRegionBindings: 0, maximumProtectedAppearances: 0, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: 3_000_000,
    streamedTierQualification: CREATIVE_ASSIGNMENT_S1_QUALIFICATION_V1, admission: 'native-and-resource-qualified',
    nativeEvidence: Object.freeze({ boundary: 'factory', width: 2000, height: 1500, precisionModes, evidenceCommit: '7da9302a', caseCount: 6 }),
    layeredEvidence: Object.freeze({ boundary: 'factory', width: 2000, height: 1500, precisionModes, evidenceCommit: 'cbd6a64d8', caseCount: 30 }),
  }),
  /**
   * CP2 §1: a row may advertise only a complete chain. Every link this row needs is now measured on
   * both backends at the 3 MP bound it declares, so its 3 MP `resourceQualifiedPixels` is a receipt
   * rather than a promise, and `hostEnabled` is the single switch — the private canvas host derives
   * its native strategy, its protection admission and its region bound from this row through
   * `regions/regionProtection.ts`, so there is no second flag to keep in step.
   *
   * - Native masked backdrop algebra (`Pi = mix(Pi-1, Li(Pi-1), mi)`), 24 cases on RGBA16F and RGBA8
   *   at the compositor core: `f0763c32`, already named in `nativeEvidence` below.
   * - Three ordered retained regions at 2000x1500 on both backends, with refinement, removal and
   *   history: `9f8c8556`.
   * - The frozen protected appearance's own retention, charged per proof path instead of one blanket
   *   term, which is what qualifies float 3 MP protection under the unchanged proof-byte ceiling
   *   (489,554,432 B of 536,870,912 B), with the reference bound to an independently retained freeze
   *   digest: `2d8aee1d` and `f90e3f7c`.
   * - The product path this row turns on — an ongoing protected appearance beside the reviewed area
   *   that names it, released only explicitly: `9da023ba`.
   *
   * The model-origin profile retains its 3 MP policy and proof-byte ceiling. This
   * row declares no model streamed tier. Local native operations use preview rendering instead;
   * a protected appearance still retains full frames under its separate measured resource contract.
   */
  'masked-pointwise-v1': Object.freeze({
    profileId: 'masked-pointwise-v1', hostEnabled: true, strategy: 'masked-adjustment-v1', sourceTiers: Object.freeze(['S0', 'S2', 'S3'] as const),
    wholePhotoOperations: CREATIVE_ASSIGNMENT_WHOLE_PHOTO_OPERATIONS_V1, localOperations: CREATIVE_ASSIGNMENT_W1_REGIONAL_OPERATIONS_V1,
    maximumRegionBindings: 3, maximumProtectedAppearances: 1, maximumPolicyPixels: 3_000_000, resourceQualifiedPixels: 3_000_000,
    streamedTierQualification: null, admission: 'native-and-resource-qualified',
    nativeEvidence: Object.freeze({ boundary: 'compositor-core', width: 9, height: 5, precisionModes, evidenceCommit: 'f0763c32', caseCount: 24 }),
  }),
});

/** Exact stage metadata for the host. Selecting a pending profile cannot enable execution. */
export function creativeAssignmentReleaseProfileV1(profileId: CreativeAssignmentReleaseProfileIdV1): CreativeAssignmentReleaseProfileV1 {
  return CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1[profileId];
}

/**
 * The finite release matrix chooses capabilities; native currentness/resources remain private.
 *
 * A shape only reaches the masked row when it needs what that row alone qualifies: a protected
 * appearance, or a second and third retained region. One region without a protection stays on the
 * pre-existing W1 release, so promoting the masked row widens what is admitted and narrows nothing.
 */
export function creativeAssignmentDefaultReleaseProfileV1(graph: Pick<CreativeAssignmentGraphV1, 'regions' | 'protection'>): CreativeAssignmentReleaseProfileIdV1 {
  if (graph.regions.length === 0 && graph.protection === null) return 'whole-photo-seven-v1';
  return graph.protection !== null || graph.regions.length > 1 ? 'masked-pointwise-v1' : 'w1-local-v1';
}

export function creativeAssignmentOperationSupportV1(input: Readonly<{
  operation: CreativeAssignmentOperationValueV1;
  subjectBackgroundCapability?: SubjectBackgroundCapabilityV1;
  attemptOrigin?: 'local' | 'model';
  source: CreativeAssignmentSourceV1;
  graph: CreativeAssignmentGraphV1 | CreativeAssignmentLayerProgramV1;
  scope: CreativeAssignmentScopeV1;
  /** Trusted host selection only. Pending profiles still return guided support. */
  profileId?: CreativeAssignmentReleaseProfileIdV1;
}>): CreativeAssignmentSupportV1 {
  const { operation, source, scope } = input;
  if (!parseCreativeAssignmentOperationValueV1(operation) || !parseCreativeAssignmentSourceV1(source)) return 'unsupported';
  const graph = isAdmittedCreativeAssignmentProgramV1(input.graph) ? input.graph : parseCreativeAssignmentGraphV1(input.graph);
  if (!graph) return 'unsupported';
  const activeOperations = 'pre' in graph ? graph.pre.map(layer => layer.operation) : graph.operations;
  const privateGraph = graph.regions.some(region => subjectBackgroundCapabilityAdmitsV1(input.subjectBackgroundCapability, input.attemptOrigin, region));
  const profile = CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1[input.profileId ?? (privateGraph ? 'masked-pointwise-v1' : creativeAssignmentDefaultReleaseProfileV1(graph))];
  if (!profile || !profile.hostEnabled) return 'guided';
  if (profile.admission !== 'existing-bounded-release' && profile.resourceQualifiedPixels === null) return 'guided';
  // A source tier with its own streamed qualification is measured on its own row and never inherits
  // the profile's 3 MP resource qualification; every other tier is unchanged.
  const streamed = profile.streamedTierQualification;
  const tierQualified = creativeAssignmentStreamedTierAdmitsV1(streamed, source, scope);
  const localNative = input.attemptOrigin === 'local' && graph.protection === null;
  const maximumPixels = localNative ? Number.MAX_SAFE_INTEGER : tierQualified ? streamed!.qualifiedPixels
    : Math.min(profile.maximumPolicyPixels, profile.resourceQualifiedPixels ?? profile.maximumPolicyPixels);
  // S1 exists on this profile only so its streamed row can be reached; it has no qualification of its
  // own anywhere else. The profile's 3 MP `resourceQualifiedPixels` was measured on S0/S2/S3 native
  // evidence, so an S1 source the streamed envelope does not admit stays guided rather than borrowing
  // another tier's receipts.
  if (source.sourceTier === 'S1' && !tierQualified && !localNative) return 'guided';
  if (!(profile.sourceTiers.includes(source.sourceTier) || localNative && (source.sourceTier === 'S1' || privateGraph && source.sourceTier === 'S4')) || source.width * source.height > maximumPixels
    || (graph.protection === null ? 0 : 1) > profile.maximumProtectedAppearances || graph.regions.length > profile.maximumRegionBindings) return 'guided';
  const localAttempt = input.attemptOrigin === 'local';
  const operations = localNative ? scope.kind === 'whole-photo' ? CREATIVE_ASSIGNMENT_LOCAL_DEVICE_OPERATIONS_V1 : CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1
    : localAttempt && scope.kind === 'region' ? CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1
    : tierQualified ? streamed!.operations
    : scope.kind === 'whole-photo' ? profile.wholePhotoOperations : profile.localOperations;
  const privateRegion = scope.kind === 'region' && subjectBackgroundCapabilityAdmitsV1(input.subjectBackgroundCapability, input.attemptOrigin, graph.regions.find(region => region.regionId === scope.regionId));
  const privateOperation = privateRegion && CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(operation.kind);
  // A new layer from the marked area is drafted only on the device, only in a marked area, and alone: its Keep is
  // its own single-command History transaction (`creativePartnerLayerFromArea.ts`).
  const layerFromArea = operation.kind === 'layer-from-area';
  if (layerFromArea && (!localNative || scope.kind !== 'region' || graph.protection !== null
    || activeOperations.some(op => op.kind !== 'layer-from-area'))) return 'guided';
  if ((!operations.includes(operation.kind) && !privateOperation && !layerFromArea) || (!privateRegion && operation.kind === 'temperature' && operation.tintPermille !== 0 && (scope.kind === 'region' || profile.profileId === 'w1-local-v1'))) return 'guided';
  // The looks of the same draft lie over a removal. A new frame or other new pixels are a Keep of their own.
  if (operation.kind === 'mark-removal' && (graph.protection !== null
    || activeOperations.some(op => op.kind !== 'mark-removal' && !CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(op.kind)))) return 'guided';
  // Denoise, product framing/shadow and geometry commit through distinct single-command History transactions.
  if (operation.kind === 'denoise' && activeOperations.some(op => op.kind === 'crop' || op.kind === 'straighten' || op.kind === 'frame-subject' || op.kind === 'floor-shadow')) return 'guided';
  if ((operation.kind === 'crop' || operation.kind === 'straighten') && activeOperations.some(op => op.kind === 'denoise' || op.kind === 'frame-subject' || op.kind === 'floor-shadow')) return 'guided';
  if ((operation.kind === 'frame-subject' || operation.kind === 'floor-shadow') && activeOperations.some(op => op.kind === 'crop' || op.kind === 'straighten' || op.kind === 'denoise')) return 'guided';
  if (scope.kind === 'region' && !graph.regions.some(region => region.regionId === scope.regionId && region.polarity === 'edit-inside')) return 'needs-target';
  return 'executable';
}

/** Complete-graph preflight for the private host. It is not a resource or preservation witness. */
export function creativeAssignmentGraphSupportV1(input: Readonly<{
  graph: CreativeAssignmentGraphV1;
  source: CreativeAssignmentSourceV1;
  subjectBackgroundCapability?: SubjectBackgroundCapabilityV1;
  attemptOrigin?: 'local' | 'model';
  profileId?: CreativeAssignmentReleaseProfileIdV1;
}>): Readonly<{ support: CreativeAssignmentSupportV1; profileId: CreativeAssignmentReleaseProfileIdV1; nativeProofRequired: true }> {
  const graph = parseCreativeAssignmentGraphV1(input.graph), source = parseCreativeAssignmentSourceV1(input.source);
  const privateGraph = graph?.regions.some(region => subjectBackgroundCapabilityAdmitsV1(input.subjectBackgroundCapability, input.attemptOrigin, region));
  const profileId = input.profileId ?? (privateGraph ? 'masked-pointwise-v1' : graph ? creativeAssignmentDefaultReleaseProfileV1(graph) : 'w1-local-v1');
  if (!graph || !source) return { support: 'unsupported', profileId, nativeProofRequired: true };
  // Even an empty graph must meet the source, region, protection and profile envelope.
  const probe = creativeAssignmentOperationSupportV1({ operation: { kind: 'exposure', exposureMilliEv: 0 }, scope: { kind: 'whole-photo' }, graph, source, profileId, attemptOrigin: input.attemptOrigin, subjectBackgroundCapability: input.subjectBackgroundCapability });
  if (probe !== 'executable') return { support: probe, profileId, nativeProofRequired: true };
  for (const operation of graph.operations) {
    const { instanceId: _instance, scope, ...value } = operation;
    const support = creativeAssignmentOperationSupportV1({ operation: value, scope, graph, source, profileId, subjectBackgroundCapability: input.subjectBackgroundCapability, attemptOrigin: input.attemptOrigin });
    if (support !== 'executable') return { support, profileId, nativeProofRequired: true };
  }
  return { support: 'executable', profileId, nativeProofRequired: true };
}
