import { describe, expect, it } from 'vitest';
import { selectGeneralImageCollectionSample } from './collectionSample';
import type { GeneralImageCollectionImageMember } from './collectionTypes';

function member(index: number, width = 100, height = 100, encodedBytes = 1000): GeneralImageCollectionImageMember {
  return { memberId: `member-${index}`, index, kind: 'image', source: { originalSha256: index.toString(16).padStart(64, '0'), sourcePixelDigest: index.toString(16).padStart(64, '0'), width, height, encodedBytes, decodeRevision: 'general-image-raster-decode-v1' }, invocation: { parameters: [], referenceBindings: [] }, invocationDigest: 'a'.repeat(64) };
}

describe('deterministic collection metadata sample', () => {
  it('keeps first eligible and returns stable manifest order for a 500-member census', () => {
    const members = Array.from({ length: 500 }, (_, index) => member(index, index % 2 ? 100 : 200, index % 3 ? 100 : 200));
    const first = selectGeneralImageCollectionSample(members)!;
    expect(first).toHaveLength(12);
    expect(first[0]?.memberId).toBe('member-0');
    expect(first.map(value => value.index)).toEqual([...first.map(value => value.index)].sort((left, right) => left - right));
    expect(selectGeneralImageCollectionSample(members)).toEqual(first);
  });
  it('prioritizes unseen aspect, area and encoded strata over repeated early members', () => {
    const members = Array.from({ length: 20 }, (_, index) => member(index));
    members[19] = member(19, 1000, 1800, 3 * 1024 * 1024);
    const sample = selectGeneralImageCollectionSample(members)!;
    expect(sample.some(value => value.memberId === 'member-19')).toBe(true);
    expect(sample[0]?.memberId).toBe('member-0');
  });
  it('counts distinct pixel identities independently from encoded bytes and caps total source pixels', () => {
    const first = member(0, 2000, 1000);
    const duplicate = { ...member(1, 2000, 1000), source: { ...first.source, originalSha256: 'b'.repeat(64), encodedBytes: 2000 } };
    const members = [first, duplicate, ...Array.from({ length: 18 }, (_, index) => member(index + 2, 2000, 1000))];
    const sample = selectGeneralImageCollectionSample(members)!;
    expect(sample).toHaveLength(6);
    expect(sample.some(value => value.memberId === duplicate.memberId)).toBe(false);
    expect(sample.reduce((total, value) => total + value.source.width * value.source.height, 0)).toBe(12_000_000);
  });
  it('conservatively omits identical RGBA byte digests arranged in different dimensions', () => {
    const first = member(0, 200, 100);
    const rearranged = { ...member(1, 100, 200), source: { ...first.source, width: 100, height: 200 } };
    expect(selectGeneralImageCollectionSample([first, rearranged])).toBeNull();
  });
  it('returns unavailable for fewer than two distinct eligible identities', () => {
    const first = member(0);
    expect(selectGeneralImageCollectionSample([])).toBeNull();
    expect(selectGeneralImageCollectionSample([first])).toBeNull();
    expect(selectGeneralImageCollectionSample([first, { ...first, index: 1, memberId: 'duplicate' }])).toBeNull();
  });
});
