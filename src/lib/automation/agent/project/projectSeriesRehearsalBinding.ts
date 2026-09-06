import { digestCanonicalJson } from '@/lib/automation/core/digest';
import type { ProjectLookTargetWitnessV1 } from '@/lib/automation/project/jobs/types';

/** Local correlation evidence. Neither the record nor its digest grants execution. */
export interface ProjectSeriesRehearsalBindingV1 {
  readonly runId: string;
  readonly keptCanaryWitness: string;
  readonly assignmentId: string;
  readonly assignmentRecordDigest: string;
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly canaryDocumentRefId: string;
  readonly recipeDigest: string;
  readonly targets: readonly ProjectLookTargetWitnessV1[];
  readonly excludedDocumentRefIds: readonly string[];
  readonly generation: number;
}

export async function projectSeriesRehearsalDigestV1(binding: ProjectSeriesRehearsalBindingV1): Promise<string> {
  const ids = binding.targets.map((target) => target.documentRefId);
  const excluded = new Set(binding.excludedDocumentRefIds);
  if (ids.length > 23 || new Set(ids).size !== ids.length || ids.includes(binding.canaryDocumentRefId)
    || excluded.size !== binding.excludedDocumentRefIds.length || [...excluded].some((id) => !ids.includes(id))
    || !Number.isSafeInteger(binding.generation) || binding.generation < 0) {
    throw new Error('Invalid rehearsal binding.');
  }
  return digestCanonicalJson({
    ...binding,
    // Canonical project order, independent of the order of checkbox presses.
    excludedDocumentRefIds: ids.filter((id) => excluded.has(id)),
    includedDocumentRefIds: ids.filter((id) => !excluded.has(id)),
  }, { maxDepth: 4, maxNodes: 512, maxStringCodeUnits: 4096, maxUtf8Bytes: 32768 }, { domain: 'project-series-rehearsal-v1' });
}

/** The original candidate list is frozen: exclusions never backfill overflow photos. */
export function projectSeriesIncludedTargetsV1(
  targets: readonly ProjectLookTargetWitnessV1[],
  excludedDocumentRefIds: ReadonlySet<string>,
): readonly ProjectLookTargetWitnessV1[] {
  return targets.filter((target) => !excludedDocumentRefIds.has(target.documentRefId))
    .map((target, ordinal) => ({ ...target, ordinal }));
}
