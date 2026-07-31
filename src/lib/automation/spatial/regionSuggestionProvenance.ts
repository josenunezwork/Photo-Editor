import type { LocalSpatialReviewMaterialization } from './localSpatialReview';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { RegionSuggestionBindingV1 } from './regionSuggestion';

export interface RegionSuggestionRequestBindingV1 {
  readonly requestId: string;
  readonly projectId: string;
  readonly projectUpdatedAt: string;
  readonly documentRefId: string;
  readonly source: Readonly<{ kind: 'handle' | 'snapshot-content-v1'; sha256: string }>;
  readonly sourceDimensions: Readonly<{ width: number; height: number; orientation: 'decoded-upright-v1' }>;
}

export function localSpatialReviewSourceDigest(materialization: LocalSpatialReviewMaterialization): string {
  return materialization.source.kind === 'handle'
    ? materialization.source.witness.sha256
    : materialization.source.sha256;
}

/**
 * Library project revisions are stored as epoch milliseconds. Keep malformed
 * values out of the authority binding before Date can throw while normalizing
 * them. ECMAScript's TimeClip range is deliberately used rather than relying
 * on engine-specific Date error behavior.
 */
function projectUpdatedAtIso(value: unknown): string | null {
  const TIME_CLIP_LIMIT_MS = 8_640_000_000_000_000;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > TIME_CLIP_LIMIT_MS) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  try { return date.toISOString(); } catch { return null; }
}

export function buildRegionSuggestionRequestBindingV1(input: {
  readonly requestId: string;
  readonly project: Pick<LibraryProject, 'id' | 'updatedAt'>;
  readonly target: Pick<LibraryDocumentRef, 'id'>;
  readonly materialization: LocalSpatialReviewMaterialization;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}): RegionSuggestionRequestBindingV1 | null {
  if (input.materialization.documentRefId !== input.target.id) return null;
  const projectUpdatedAt = projectUpdatedAtIso(input.project.updatedAt);
  if (projectUpdatedAt === null) return null;
  return Object.freeze({
    requestId: input.requestId,
    projectId: input.project.id,
    projectUpdatedAt,
    documentRefId: input.target.id,
    source: Object.freeze({ kind: input.materialization.source.kind, sha256: localSpatialReviewSourceDigest(input.materialization) }),
    sourceDimensions: Object.freeze({ width: input.sourceWidth, height: input.sourceHeight, orientation: 'decoded-upright-v1' }),
  });
}

/** Fails closed if any local identity that authorized the prepared request changed. */
export function regionSuggestionRequestBindingIsCurrentV1(
  binding: RegionSuggestionRequestBindingV1,
  input: Omit<Parameters<typeof buildRegionSuggestionRequestBindingV1>[0], 'requestId'>,
): boolean {
  const current = buildRegionSuggestionRequestBindingV1({ ...input, requestId: binding.requestId });
  return current !== null &&
    current.projectId === binding.projectId &&
    current.projectUpdatedAt === binding.projectUpdatedAt &&
    current.documentRefId === binding.documentRefId &&
    current.source.kind === binding.source.kind &&
    current.source.sha256 === binding.source.sha256 &&
    current.sourceDimensions.width === binding.sourceDimensions.width &&
    current.sourceDimensions.height === binding.sourceDimensions.height &&
    current.sourceDimensions.orientation === binding.sourceDimensions.orientation;
}

/** Reconstructs the current artifact binding only after the prepared authority still matches. */
export function buildCurrentRegionSuggestionArtifactBindingV1(input: {
  readonly request: RegionSuggestionRequestBindingV1;
  readonly project: Pick<LibraryProject, 'id' | 'updatedAt'>;
  readonly target: Pick<LibraryDocumentRef, 'id'>;
  readonly materialization: LocalSpatialReviewMaterialization;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly preview: RegionSuggestionBindingV1['preview'];
  readonly queryDigest: string;
  readonly model: string;
  readonly providerFunctionCall: RegionSuggestionBindingV1['providerFunctionCall'];
}): RegionSuggestionBindingV1 | null {
  if (!regionSuggestionRequestBindingIsCurrentV1(input.request, input)) return null;
  return Object.freeze({
    ...input.request,
    preview: Object.freeze({ ...input.preview }),
    queryDigest: input.queryDigest,
    planningProfile: 'region-suggestion-v1',
    model: input.model,
    providerFunctionCall: Object.freeze({ ...input.providerFunctionCall }),
  });
}
