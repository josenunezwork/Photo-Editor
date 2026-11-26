import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { retainCreativeAssignmentProgramV1 } from './assignmentProgram';
import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1, ProjectContextManifestV1, ProjectContextMaterialV1, SeriesDraftManifestV1, SeriesKeepReviewV1, SeriesPublicationJournalV1 } from './assignmentTypes';
import {
  CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentDraftV1,
  parseCreativeAssignmentGraphV1, parseProjectContextManifestV1, parseProjectContextMaterialV1, parseProjectContextPayloadV1, parseSeriesDraftManifestV1, parseSeriesKeepReviewV1, parseSeriesPublicationJournalV1,
} from './assignmentValidation';

/** Stable semantic order is retained; keys are canonicalized, operations never reordered. */
export function canonicalCreativeAssignmentGraphV1(value: unknown): string | null {
  const graph = parseCreativeAssignmentGraphV1(value);
  return graph ? canonicalStableJson(graph, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) : null;
}
/** Not a publication proof. This binds only the finite detached semantic graph. */
export async function digestCreativeAssignmentGraphV1(value: unknown): Promise<string | null> {
  const canonical = canonicalCreativeAssignmentGraphV1(value);
  return canonical === null ? null : sha256Text(canonical, { domain: 'creative-assignment-graph-v1' });
}
export async function createCreativeAssignmentDraftV1(input: Readonly<{
  assignmentId: string; branchId: string; parentBranchId: string | null; intentRevision: number; graph: CreativeAssignmentGraphV1;
}>): Promise<CreativeAssignmentDraftV1 | null> {
  // Snapshot the whole envelope synchronously before hashing, including caller-controlled IDs.
  let candidate: CreativeAssignmentDraftV1 | null;
  try {
    const snapshot: unknown = JSON.parse(canonicalStableJson(input, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1));
    if (!parseCreativeAssignmentGraphV1(input.graph) || Object.is(input.intentRevision, -0)) return null;
    const record = snapshot as typeof input;
    if (Object.keys(record).length !== 5) return null;
    candidate = parseCreativeAssignmentDraftV1({ ...record, sourceDigest: record.graph.sourceDigest, graphDigest: '0'.repeat(64) });
  } catch { return null; }
  if (!candidate) return null;
  retainCreativeAssignmentProgramV1(input.graph, candidate.graph);
  const graphDigest = await digestCreativeAssignmentGraphV1(candidate.graph);
  return graphDigest ? Object.freeze({ ...candidate, graphDigest }) : null;
}
export async function verifyCreativeAssignmentDraftV1(value: unknown): Promise<CreativeAssignmentDraftV1 | null> {
  const draft = parseCreativeAssignmentDraftV1(value);
  if (!draft) return null;
  try {
    const originalGraph = Object.getOwnPropertyDescriptor(value, 'graph')?.value as CreativeAssignmentGraphV1 | undefined;
    if (originalGraph) retainCreativeAssignmentProgramV1(originalGraph, draft.graph);
  } catch { /* A caller-owned object cannot affect verification of the detached snapshot. */ }
  return await digestCreativeAssignmentGraphV1(draft.graph) === draft.graphDigest ? draft : null;
}
/** The manifest's own digest is excluded from its domain-separated payload. */
export async function digestProjectContextManifestV1(value: unknown): Promise<string | null> {
  const manifest = parseProjectContextManifestV1(value);
  if (!manifest) return null;
  const { manifestDigest: _digest, ...payload } = manifest;
  return sha256Text(canonicalStableJson(payload, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1), { domain: 'project-context-manifest-v1' });
}
export async function verifyProjectContextManifestV1(value: unknown): Promise<ProjectContextManifestV1 | null> {
  const manifest = parseProjectContextManifestV1(value);
  if (!manifest) return null;
  return await digestProjectContextManifestV1(manifest) === manifest.manifestDigest ? manifest : null;
}

export function canonicalProjectContextPayloadV1(value: unknown): string | null {
  const payload = parseProjectContextPayloadV1(value);
  return payload ? canonicalStableJson(payload, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) : null;
}
export async function digestProjectContextPayloadV1(value: unknown): Promise<string | null> {
  const canonical = canonicalProjectContextPayloadV1(value);
  return canonical === null ? null : sha256Text(canonical, { domain: 'project-context-payload-v1' });
}

export async function digestSeriesDraftManifestV1(value: unknown): Promise<string | null> {
  const manifest = parseSeriesDraftManifestV1(value);
  if (!manifest) return null;
  const { manifestDigest: _digest, ...payload } = manifest;
  return sha256Text(canonicalStableJson(payload, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1), { domain: 'series-draft-manifest-v1' });
}
/** Digest verification does not revive private template, frame, context or publication tickets. */
export async function verifySeriesDraftManifestV1(value: unknown): Promise<SeriesDraftManifestV1 | null> {
  const manifest = parseSeriesDraftManifestV1(value);
  if (!manifest || manifest.context !== null && !await verifyProjectContextManifestV1(manifest.context)) return null;
  return await digestSeriesDraftManifestV1(manifest) === manifest.manifestDigest ? manifest : null;
}
export async function digestSeriesKeepReviewV1(value: unknown): Promise<string | null> {
  const review = parseSeriesKeepReviewV1(value);
  if (!review) return null;
  const { reviewDigest: _digest, ...payload } = review;
  return sha256Text(canonicalStableJson(payload, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1), { domain: 'series-keep-review-v1' });
}
export async function verifySeriesKeepReviewV1(value: unknown, manifestValue: unknown): Promise<SeriesKeepReviewV1 | null> {
  // Snapshot both independently before the first await. Neither retained caller object is read later.
  const review = parseSeriesKeepReviewV1(value); const manifestSnapshot = parseSeriesDraftManifestV1(manifestValue);
  if (!review || !manifestSnapshot) return null;
  const manifest = await verifySeriesDraftManifestV1(manifestSnapshot);
  if (!manifest || review.manifestId !== manifest.manifestId || review.manifestDigest !== manifest.manifestDigest
    || review.seriesId !== manifest.scope.seriesId || review.scopeRevision !== manifest.scope.scopeRevision) return null;
  const selected = new Set(review.selectedRefIds);
  const expected = manifest.targets.filter(target => selected.has(target.documentRefId));
  if (expected.length !== review.selectedRefIds.length || expected.some((target, index) => target.disposition !== 'ready' || target.documentRefId !== review.selectedRefIds[index])) return null;
  return await digestSeriesKeepReviewV1(review) === review.reviewDigest ? review : null;
}

/** Verifies referenced immutable descriptors, never current Library heads or native authority. */
export async function verifySeriesPublicationJournalV1(value: unknown): Promise<SeriesPublicationJournalV1 | null> {
  const journal = parseSeriesPublicationJournalV1(value);
  if (!journal || !await verifySeriesKeepReviewV1(journal.review, journal.manifest)) return null;
  return journal;
}

/** Verifies immutable material payloads and membership. It cannot certify the derived
 * numeric values: those require the private current-context resolver and its example checks. */
export async function verifyProjectContextMaterialV1(value: unknown, manifestValue: unknown): Promise<ProjectContextMaterialV1 | null> {
  const manifestSnapshot = parseProjectContextManifestV1(manifestValue);
  if (!manifestSnapshot) return null;
  const material = parseProjectContextMaterialV1(value, manifestSnapshot);
  if (!material || !await verifyProjectContextManifestV1(manifestSnapshot)) return null;
  for (const entry of material.entries) if (await digestProjectContextPayloadV1(entry.payload) !== entry.dependency.digest) return null;
  if (material.standingBrief) {
    const briefDigest = await sha256Text(canonicalStableJson(material.standingBrief.brief, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1), { domain: 'project-context-brief-v1' });
    if (briefDigest !== material.standingBrief.dependency.digest) return null;
  }
  return material;
}
