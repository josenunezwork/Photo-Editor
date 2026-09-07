import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1, ProjectContextManifestV1 } from './assignmentTypes';
import {
  CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentDraftV1,
  parseCreativeAssignmentGraphV1, parseProjectContextManifestV1, parseProjectContextPayloadV1,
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
  const graphDigest = await digestCreativeAssignmentGraphV1(candidate.graph);
  return graphDigest ? Object.freeze({ ...candidate, graphDigest }) : null;
}
export async function verifyCreativeAssignmentDraftV1(value: unknown): Promise<CreativeAssignmentDraftV1 | null> {
  const draft = parseCreativeAssignmentDraftV1(value);
  if (!draft) return null;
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
