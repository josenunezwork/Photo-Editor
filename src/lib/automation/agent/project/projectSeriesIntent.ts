import type { LibraryProject } from '@/lib/library/types';
import type { CreativeSeriesNeutralPatchV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { parseCreativeSeriesIntentV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { ProjectSeriesPreparationInputV1 } from './projectSeriesAdaptation';

export interface ProjectSeriesIntentChoiceV1 {
  readonly intentId: string;
  readonly manifestId: string;
  readonly revision: number;
  readonly canaryDocumentRefId: string;
  readonly orderedOtherTargetIds: readonly string[];
  readonly excludedRefIds: readonly string[];
  readonly preserveMoodRefIds: readonly string[];
  readonly neutralPatches: readonly CreativeSeriesNeutralPatchV1[];
  /** A person's explicit confirmation, never inferred from an earlier Keep. */
  readonly comparableLightingConfirmed: boolean;
}

/** First reachable slice: one explicitly confirmed lighting group, with the saved kept example as anchor. */
export function createProjectSeriesPreparationInputV1(project: LibraryProject, assignmentId: string, assignmentDigest: string, choice: ProjectSeriesIntentChoiceV1): ProjectSeriesPreparationInputV1 | null {
  if (!choice.comparableLightingConfirmed || choice.orderedOtherTargetIds.length === 0 || choice.orderedOtherTargetIds.length > 23
    || choice.orderedOtherTargetIds.includes(choice.canaryDocumentRefId)) return null;
  const targetRefIds = [choice.canaryDocumentRefId, ...choice.orderedOtherTargetIds];
  const intent = parseCreativeSeriesIntentV1({ version: 'creative-series-intent-v1', id: choice.intentId, projectId: project.id, revision: choice.revision, canaryRefId: choice.canaryDocumentRefId,
    groups: [{ id: 'confirmed-lighting-group', anchorRefId: choice.canaryDocumentRefId, targetRefIds }], excludedRefIds: choice.excludedRefIds, preserveMoodRefIds: choice.preserveMoodRefIds, neutralPatches: choice.neutralPatches });
  if (!intent) return null;
  const heads = [];
  for (const documentRefId of targetRefIds) {
    const ref = project.documents.find((candidate) => candidate.id === documentRefId);
    if (!ref || ref.source.kind !== 'snapshot' || !Number.isSafeInteger(ref.revisionAtAdd) || ref.revisionAtAdd! < 0) return null;
    heads.push({ documentRefId, headTileId: ref.source.tileDocumentId, snapshotRevision: ref.revisionAtAdd!, groupId: intent.groups[0].id, anchorRefId: choice.canaryDocumentRefId });
  }
  return Object.freeze({ id: choice.manifestId, assignmentId, assignmentDigest, projectUpdatedAt: project.updatedAt, intent, heads: Object.freeze(heads.map((head) => Object.freeze(head))) });
}
