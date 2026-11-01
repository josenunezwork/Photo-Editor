import type { GeneralImageCollectionImageMember, GeneralImageCollectionMember } from './collectionTypes';

export const GENERAL_IMAGE_COLLECTION_SAMPLE_RECIPE = 'general-image-collection-metadata-strata-v1' as const;

function pixelIdentity(member: GeneralImageCollectionImageMember): string {
  return JSON.stringify([member.source.sourcePixelDigest, member.source.width, member.source.height, member.source.decodeRevision]);
}
function strata(member: GeneralImageCollectionImageMember): readonly string[] {
  const { width, height, encodedBytes } = member.source;
  const ratio = width / height;
  return [ratio < 0.8 ? 'portrait' : ratio > 1.25 ? 'landscape' : 'square',
    width * height <= 250_000 ? 'small' : width * height <= 1_000_000 ? 'medium' : 'large',
    encodedBytes <= 256 * 1024 ? 'compact' : encodedBytes <= 2 * 1024 * 1024 ? 'medium' : 'large'];
}

/** Metadata diversity describes this bounded sample; it makes no semantic coverage claim. */
export function selectGeneralImageCollectionSample(members: readonly GeneralImageCollectionMember[]): readonly GeneralImageCollectionImageMember[] | null {
  if (members.length > 500 || members.some((member, index) => member.index !== index)) throw new Error('Invalid sample manifest order.');
  const seen = new Set<string>();
  const eligible = members.filter((member): member is GeneralImageCollectionImageMember => {
    if (member.kind !== 'image') return false;
    const { width, height, encodedBytes } = member.source;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 2_000_000 || !Number.isSafeInteger(encodedBytes) || encodedBytes < 1 || encodedBytes > 32 * 1024 * 1024) throw new Error('Invalid sample source.');
    const key = pixelIdentity(member);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  const first = eligible[0];
  if (!first || eligible.length < 2) return null;
  const chosen = new Set([first.memberId]);
  let pixels = first.source.width * first.source.height;
  const covered = strata(first).map(value => new Set([value]));
  while (chosen.size < 12) {
    let best: GeneralImageCollectionImageMember | null = null;
    let bestScore = -1;
    for (const member of eligible) {
      if (chosen.has(member.memberId) || pixels + member.source.width * member.source.height > 12_000_000) continue;
      const score = strata(member).reduce((sum, value, index) => sum + (covered[index]!.has(value) ? 0 : 1), 0);
      if (score > bestScore) { best = member; bestScore = score; }
    }
    if (!best) break;
    chosen.add(best.memberId); pixels += best.source.width * best.source.height;
    strata(best).forEach((value, index) => covered[index]!.add(value));
  }
  if (chosen.size < 2) return null;
  return Object.freeze(eligible.filter(member => chosen.has(member.memberId)).map(member => Object.freeze({ ...member, source: Object.freeze({ ...member.source }) })));
}
