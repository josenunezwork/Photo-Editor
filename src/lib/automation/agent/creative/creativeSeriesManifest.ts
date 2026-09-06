import { isExactDataRecord } from '@/lib/automation/guards';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import type {
  CreativeSeriesAcceptanceV1, CreativeSeriesGroupV1, CreativeSeriesIntentV1, CreativeSeriesManifestV1,
  CreativeSeriesNeutralPatchV1, CreativeSeriesTargetDecisionV1, CreativeSeriesExceptionCodeV1,
} from './creativeSessionTypes';
import { creativeCounterIsValidV1, creativeIdentifierIsValidV1 } from './creativeSessionValidation';

const EXCEPTIONS: readonly CreativeSeriesExceptionCodeV1[] = ['insufficient-samples', 'exposure-out-of-range', 'neutral-patch-unavailable', 'neutral-candidate-unavailable', 'clipping-increased', 'source-drift', 'unsupported-source', 'preservation-unverifiable'];
const BUDGET = { maxDepth: 10, maxNodes: 4096, maxStringCodeUnits: 32_768, maxUtf8Bytes: 65_536 } as const;
function keys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  return Object.keys(value).length === expected.length && expected.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
function array(input: unknown, min: number, max: number): readonly unknown[] | null {
  if (!Array.isArray(input) || input.length < min || input.length > max || Object.getOwnPropertySymbols(input).length || Object.keys(input).length !== input.length) return null;
  for (let i = 0; i < input.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(i));
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null;
  }
  return input;
}
function ids(input: unknown, min: number, max: number): readonly string[] | null {
  const values = array(input, min, max);
  if (!values || !values.every(creativeIdentifierIsValidV1) || new Set(values).size !== values.length) return null;
  return Object.freeze([...values]);
}

export function parseCreativeSeriesIntentV1(input: unknown): CreativeSeriesIntentV1 | null {
  try {
    if (!isExactDataRecord(input) || !keys(input, ['version', 'id', 'projectId', 'revision', 'canaryRefId', 'groups', 'excludedRefIds', 'preserveMoodRefIds', 'neutralPatches'])) return null;
    const { id, projectId, revision, canaryRefId } = input;
    if (input.version !== 'creative-series-intent-v1' || !creativeIdentifierIsValidV1(id) || !creativeIdentifierIsValidV1(projectId)
      || !creativeCounterIsValidV1(revision) || !creativeIdentifierIsValidV1(canaryRefId)) return null;
    const rawGroups = array(input.groups, 1, 3), excludedRefIds = ids(input.excludedRefIds, 0, 24), preserveMoodRefIds = ids(input.preserveMoodRefIds, 0, 24), rawPatches = array(input.neutralPatches, 0, 24);
    if (!rawGroups || !excludedRefIds || !preserveMoodRefIds || !rawPatches) return null;
    const groups: CreativeSeriesGroupV1[] = [], targets = new Set<string>(), groupIds = new Set<string>();
    for (const item of rawGroups) {
      if (!isExactDataRecord(item) || !keys(item, ['id', 'anchorRefId', 'targetRefIds']) || !creativeIdentifierIsValidV1(item.id) || groupIds.has(item.id) || !creativeIdentifierIsValidV1(item.anchorRefId)) return null;
      const targetRefIds = ids(item.targetRefIds, 1, 24);
      if (!targetRefIds || !targetRefIds.includes(item.anchorRefId)) return null;
      for (const target of targetRefIds) { if (targets.has(target)) return null; targets.add(target); }
      groupIds.add(item.id); groups.push(Object.freeze({ id: item.id, anchorRefId: item.anchorRefId, targetRefIds }));
    }
    if (targets.size > 24 || !targets.has(canaryRefId) || excludedRefIds.some((id) => !targets.has(id)) || preserveMoodRefIds.some((id) => !targets.has(id))) return null;
    const neutralPatches: CreativeSeriesNeutralPatchV1[] = [], seenPatches = new Set<string>();
    for (const item of rawPatches) {
      if (!isExactDataRecord(item) || !keys(item, ['documentRefId', 'headTileId', 'rect']) || !creativeIdentifierIsValidV1(item.documentRefId)
        || !targets.has(item.documentRefId) || seenPatches.has(item.documentRefId) || !creativeIdentifierIsValidV1(item.headTileId)
        || !isExactDataRecord(item.rect) || !keys(item.rect, ['x', 'y', 'width', 'height'])) return null;
      const { x, y, width, height } = item.rect;
      if (!creativeCounterIsValidV1(x) || !creativeCounterIsValidV1(y) || !creativeCounterIsValidV1(width) || !creativeCounterIsValidV1(height) || width === 0 || height === 0
        || x + width > 1_000_000 || y + height > 1_000_000) return null;
      seenPatches.add(item.documentRefId); neutralPatches.push(Object.freeze({ documentRefId: item.documentRefId, headTileId: item.headTileId, rect: Object.freeze({ x, y, width, height }) }));
    }
    return Object.freeze({ version: 'creative-series-intent-v1', id, projectId, revision, canaryRefId, groups: Object.freeze(groups), excludedRefIds, preserveMoodRefIds, neutralPatches: Object.freeze(neutralPatches) });
  } catch { return null; }
}

export function parseCreativeSeriesManifestV1(input: unknown, intentInput: CreativeSeriesIntentV1): CreativeSeriesManifestV1 | null {
  try {
    const intent = parseCreativeSeriesIntentV1(intentInput);
    if (!intent || !isExactDataRecord(input) || !keys(input, ['version', 'id', 'assignmentId', 'assignmentDigest', 'projectId', 'projectUpdatedAt', 'intentDigest', 'canaryRefId', 'targets'])) return null;
    const { id, assignmentId, assignmentDigest, projectId, projectUpdatedAt, intentDigest, canaryRefId } = input;
    if (input.version !== 'creative-series-manifest-v1' || !creativeIdentifierIsValidV1(id) || !creativeIdentifierIsValidV1(assignmentId)
      || !creativeIdentifierIsValidV1(assignmentDigest) || projectId !== intent.projectId || !creativeCounterIsValidV1(projectUpdatedAt)
      || !creativeIdentifierIsValidV1(intentDigest) || canaryRefId !== intent.canaryRefId) return null;
    const raw = array(input.targets, 1, 24), members = intent.groups.flatMap((g) => g.targetRefIds);
    if (!raw || raw.length !== members.length) return null;
    const targets: CreativeSeriesTargetDecisionV1[] = [], seen = new Set<string>();
    const headKeys = ['documentRefId', 'headTileId', 'snapshotRevision', 'groupId', 'anchorRefId', 'disposition'];
    for (const item of raw) {
      if (!isExactDataRecord(item) || !creativeIdentifierIsValidV1(item.documentRefId) || seen.has(item.documentRefId) || !members.includes(item.documentRefId)
        || !creativeIdentifierIsValidV1(item.headTileId) || !creativeCounterIsValidV1(item.snapshotRevision)) return null;
      const group = intent.groups.find((g) => g.id === item.groupId);
      if (!group || item.anchorRefId !== group.anchorRefId || !group.targetRefIds.includes(item.documentRefId)) return null;
      const head = { documentRefId: item.documentRefId, headTileId: item.headTileId, snapshotRevision: item.snapshotRevision, groupId: group.id, anchorRefId: group.anchorRefId };
      const excluded = intent.excludedRefIds.includes(item.documentRefId);
      if (excluded && item.disposition !== 'excluded') return null;
      switch (item.disposition) {
        case 'candidate': {
          if (!keys(item, [...headKeys, 'exposureMilliEv', 'temperatureOffsetPermille', 'candidateDigest', 'proofDigest', 'previewDigest']) || item.documentRefId === canaryRefId) return null;
          const { exposureMilliEv, temperatureOffsetPermille, candidateDigest, proofDigest, previewDigest } = item;
          if (typeof exposureMilliEv !== 'number' || !Number.isInteger(exposureMilliEv) || Math.abs(exposureMilliEv) > 750 || exposureMilliEv % 50 !== 0
            || typeof temperatureOffsetPermille !== 'number' || !Number.isInteger(temperatureOffsetPermille) || Math.abs(temperatureOffsetPermille) > 100 || temperatureOffsetPermille % 10 !== 0
            || exposureMilliEv === 0 && temperatureOffsetPermille === 0
            || !creativeIdentifierIsValidV1(candidateDigest) || !creativeIdentifierIsValidV1(proofDigest) || !creativeIdentifierIsValidV1(previewDigest)) return null;
          if (temperatureOffsetPermille !== 0 && (intent.preserveMoodRefIds.includes(item.documentRefId) || !intent.neutralPatches.some((p) => p.documentRefId === item.documentRefId && p.headTileId === item.headTileId))) return null;
          targets.push(Object.freeze({ ...head, disposition: 'candidate', exposureMilliEv, temperatureOffsetPermille, candidateDigest, proofDigest, previewDigest })); break;
        }
        case 'no-op': case 'excluded':
          if (!keys(item, headKeys)) return null;
          targets.push(Object.freeze({ ...head, disposition: item.disposition })); break;
        case 'exception':
          if (!keys(item, [...headKeys, 'reason']) || typeof item.reason !== 'string' || !EXCEPTIONS.includes(item.reason as CreativeSeriesExceptionCodeV1)) return null;
          targets.push(Object.freeze({ ...head, disposition: 'exception', reason: item.reason as CreativeSeriesExceptionCodeV1 })); break;
        default: return null;
      }
      seen.add(item.documentRefId);
    }
    return Object.freeze({ version: 'creative-series-manifest-v1', id, assignmentId, assignmentDigest, projectId, projectUpdatedAt, intentDigest, canaryRefId, targets: Object.freeze(targets) });
  } catch { return null; }
}

export async function digestCreativeSeriesManifestV1(input: unknown, intentInput: CreativeSeriesIntentV1): Promise<string | null> {
  try {
    const parsed = parseCreativeSeriesManifestV1(input, intentInput), intent = parseCreativeSeriesIntentV1(intentInput);
    if (!parsed || !intent || parsed.intentDigest !== await digestCanonicalJson(intent, BUDGET)) return null;
    return await digestCanonicalJson(parsed, BUDGET);
  } catch { return null; }
}
export async function digestCreativeSeriesIntentV1(input: unknown): Promise<string | null> {
  try { const parsed = parseCreativeSeriesIntentV1(input); return parsed ? await digestCanonicalJson(parsed, BUDGET) : null; } catch { return null; }
}

/** Digest must come from digestCreativeSeriesManifestV1; descriptor grants nothing. */
export function parseCreativeSeriesAcceptanceV1(input: unknown, manifest: CreativeSeriesManifestV1, manifestDigest: string): CreativeSeriesAcceptanceV1 | null {
  try {
    if (!isExactDataRecord(input) || !keys(input, ['manifestDigest', 'selectedTargetIds', 'selectedCount']) || input.manifestDigest !== manifestDigest || !creativeIdentifierIsValidV1(manifestDigest)) return null;
    const selectedTargetIds = ids(input.selectedTargetIds, 1, 23);
    if (!selectedTargetIds || input.selectedCount !== selectedTargetIds.length) return null;
    const candidates = manifest.targets.filter((t) => t.disposition === 'candidate').map((t) => t.documentRefId);
    // Approval order follows the reviewed manifest, never a provider's reorder.
    if (candidates.filter((id) => selectedTargetIds.includes(id)).join('\0') !== selectedTargetIds.join('\0')) return null;
    return Object.freeze({ manifestDigest, selectedTargetIds, selectedCount: selectedTargetIds.length });
  } catch { return null; }
}
