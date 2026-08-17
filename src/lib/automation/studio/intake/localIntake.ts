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
} from '../contracts';
import { readDenseDataArray, readExactDataRecord } from '../../core/exactData';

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
  expected: Readonly<{ source: StudioSourceBindingV1; briefDigest: string; brandPolicyDigest?: string | null; referenceBoardDigest: string; directionDigest?: string }>,
  current: Readonly<{ source: StudioSourceBindingV1; briefDigest: string; brandPolicyDigest?: string | null; referenceBoardDigest: string; directionDigest?: string }>,
): StudioUpstreamFreshnessV1 {
  if (expected.source.sourceDigest !== current.source.sourceDigest) return Object.freeze({ stale: true, reason: 'source-digest' });
  if (expected.source.sourceRevision !== current.source.sourceRevision) return Object.freeze({ stale: true, reason: 'source-revision' });
  if (expected.briefDigest !== current.briefDigest) return Object.freeze({ stale: true, reason: 'brief-digest' });
  if ('brandPolicyDigest' in expected && expected.brandPolicyDigest !== current.brandPolicyDigest) return Object.freeze({ stale: true, reason: 'brand-policy-digest' });
  if (expected.referenceBoardDigest !== current.referenceBoardDigest) return Object.freeze({ stale: true, reason: 'reference-board-digest' });
  if ('directionDigest' in expected && expected.directionDigest !== current.directionDigest) return Object.freeze({ stale: true, reason: 'direction-digest' });
  return Object.freeze({ stale: false, reason: 'fresh' });
}

/** Keeps a construction point for callers without granting any input authority. */
export const CREATIVE_STUDIO_INTAKE_VERSION = CREATIVE_STUDIO_V1;
