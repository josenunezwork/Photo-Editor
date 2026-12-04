import { describe, expect, it } from 'vitest';
import { ProjectMethodComparisonCache } from './projectMethodComparisonCache';

const row = { ordinal: 0, documentRefId: 'photo', candidateDigest: 'first' };
const pixels = (buffer = new ArrayBuffer(16)) => ({ width: 2, height: 2, rgba: new Uint8Array(buffer) });
const comparison = () => ({ whole: { before: pixels(), after: pixels() }, detail: null, logo: null, detailLabel: '' });

describe('ProjectMethodComparisonCache', () => {
  it('reuses exact display objects only for the same photo, ordinal and saved candidate', () => {
    const cache = new ProjectMethodComparisonCache();
    const saved = comparison();
    cache.set(row, saved);
    expect(cache.get({ ...row })).toBe(saved);
    expect(cache.get({ ...row, candidateDigest: 'replacement' })).toBeUndefined();
    expect(cache.get({ ...row, documentRefId: 'another' })).toBeUndefined();
    expect(cache.get({ ...row, ordinal: 1 })).toBeUndefined();
    expect(cache.get({ ...row, candidateDigest: undefined })).toBeUndefined();
    expect(new ProjectMethodComparisonCache().get(row)).toBeUndefined();
  });

  it('evicts the least recently read comparison within the retained byte budget', () => {
    const cache = new ProjectMethodComparisonCache(64);
    cache.set(row, comparison());
    cache.set({ ...row, ordinal: 1 }, comparison());
    expect(cache.get(row)).toBeDefined();
    cache.set({ ...row, ordinal: 2 }, comparison());
    expect(cache.get(row)).toBeDefined();
    expect(cache.get({ ...row, ordinal: 1 })).toBeUndefined();
    expect(cache.get({ ...row, ordinal: 2 })).toBeDefined();
  });

  it('counts full backing buffers once and refuses oversized retained crops', () => {
    const cache = new ProjectMethodComparisonCache(32);
    const buffer = new ArrayBuffer(32);
    const shared = { ...comparison(), whole: { before: pixels(buffer), after: pixels(buffer) } };
    cache.set(row, shared);
    expect(cache.get(row)).toBe(shared);
    cache.set(row, { ...shared, detail: { before: pixels(), after: pixels() } });
    expect(cache.get(row)).toBeUndefined();
  });

  it('bounds the number of tiny comparisons too', () => {
    const cache = new ProjectMethodComparisonCache();
    for (let ordinal = 0; ordinal < 65; ordinal++) cache.set({ ...row, ordinal }, comparison());
    expect(cache.get(row)).toBeUndefined();
    expect(cache.get({ ...row, ordinal: 1 })).toBeDefined();
  });
});
