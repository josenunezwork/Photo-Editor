/**
 * Local-only Creative Studio intake helpers.  These deliberately turn an
 * operator supplied brief into the closed V1 artifacts; they never accept a
 * document identity, provider transcript, file name, path, handle, consent,
 * activation, or executable instruction.
 */
import {
  CREATIVE_STUDIO_V1,
  parseBrandPolicyV1,
  parseCreativeDirectionV1,
  parseCreativeStudioBriefV1,
  parseReferenceBoardV1,
  type BrandPolicyV1,
  type CreativeDirectionV1,
  type CreativeStudioBriefV1,
  type ReferenceBoardV1,
  type StudioSourceBindingV1,
} from '@/lib/automation/studio/contracts';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';

export interface CreativeStudioIntakeV1 {
  readonly brief: CreativeStudioBriefV1;
  readonly brandPolicy: BrandPolicyV1 | null;
  readonly referenceBoard: ReferenceBoardV1;
  readonly directions: readonly CreativeDirectionV1[];
}

export interface StudioUpstreamFreshnessV1 {
  readonly stale: boolean;
  readonly reason: 'fresh' | 'source-digest' | 'source-revision' | 'brief-digest' | 'brand-policy-digest' | 'reference-board-digest' | 'direction-digest';
}
const DIGEST = /^[a-f0-9]{64}$/u;
interface FreshnessInput { readonly source: StudioSourceBindingV1; readonly briefDigest: string; readonly brandPolicyDigest: string | null; readonly referenceBoardDigest: string; readonly directionDigest: string; }
function parseFreshnessInput(value: unknown): FreshnessInput | null {
  const record = readExactDataRecord(value, { required: ['source', 'briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'directionDigest'] });
  const source = record && readExactDataRecord(record.source, { required: ['sourceDigest', 'sourceRevision'] });
  const revision = source?.sourceRevision;
  if (!record || !source || typeof source.sourceDigest !== 'string' || !DIGEST.test(source.sourceDigest) || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || typeof record.briefDigest !== 'string' || !DIGEST.test(record.briefDigest) || !(record.brandPolicyDigest === null || (typeof record.brandPolicyDigest === 'string' && DIGEST.test(record.brandPolicyDigest))) || typeof record.referenceBoardDigest !== 'string' || !DIGEST.test(record.referenceBoardDigest) || typeof record.directionDigest !== 'string' || !DIGEST.test(record.directionDigest)) return null;
  return Object.freeze({ source: Object.freeze({ sourceDigest: source.sourceDigest, sourceRevision: revision }), briefDigest: record.briefDigest, brandPolicyDigest: record.brandPolicyDigest, referenceBoardDigest: record.referenceBoardDigest, directionDigest: record.directionDigest });
}

/** Reject identity/authority-shaped input before artifact parsers inspect it. */
export function parseCreativeStudioIntakeV1(value: unknown): CreativeStudioIntakeV1 | null {
  const record = readExactDataRecord(value, { required: ['brief', 'brandPolicy', 'referenceBoard', 'directions'] });
  if (!record) return null;
  const brief = parseCreativeStudioBriefV1(record.brief);
  const brandPolicy = record.brandPolicy === null ? null : parseBrandPolicyV1(record.brandPolicy);
  const referenceBoard = parseReferenceBoardV1(record.referenceBoard);
  const rawDirections = readDenseDataArray(record.directions, 4);
  if (!brief || (record.brandPolicy !== null && !brandPolicy) || !referenceBoard || !rawDirections) return null;
  const directions: CreativeDirectionV1[] = [];
  for (const value of rawDirections) {
    const direction = parseCreativeDirectionV1(value);
    if (!direction || directions.some((item) => item.direction === direction.direction)) return null;
    if (direction.referenceDigests.some((digest) => !referenceBoard.references.some((reference) => reference.digest === digest))) return null;
    directions.push(direction);
  }
  return Object.freeze({ brief, brandPolicy, referenceBoard, directions: Object.freeze(directions) });
}

/** A pure, non-destructive staleness signal; history is intentionally retained. */
export function studioUpstreamFreshnessV1(
  expected: unknown,
  current: unknown,
): StudioUpstreamFreshnessV1 {
  const left = parseFreshnessInput(expected); const right = parseFreshnessInput(current);
  if (!left || !right) return Object.freeze({ stale: true, reason: 'source-digest' });
  if (left.source.sourceDigest !== right.source.sourceDigest) return Object.freeze({ stale: true, reason: 'source-digest' });
  if (left.source.sourceRevision !== right.source.sourceRevision) return Object.freeze({ stale: true, reason: 'source-revision' });
  if (left.briefDigest !== right.briefDigest) return Object.freeze({ stale: true, reason: 'brief-digest' });
  if (left.brandPolicyDigest !== right.brandPolicyDigest) return Object.freeze({ stale: true, reason: 'brand-policy-digest' });
  if (left.referenceBoardDigest !== right.referenceBoardDigest) return Object.freeze({ stale: true, reason: 'reference-board-digest' });
  if (left.directionDigest !== right.directionDigest) return Object.freeze({ stale: true, reason: 'direction-digest' });
  return Object.freeze({ stale: false, reason: 'fresh' });
}

/** Keeps a construction point for callers without granting any input authority. */
export const CREATIVE_STUDIO_INTAKE_VERSION = CREATIVE_STUDIO_V1;
