import { describe, expect, it } from 'vitest';
import { buildPhotoContext, type PhotoContextInput } from './photoContext';

const full: PhotoContextInput = {
  nativeWidth: 800, nativeHeight: 600, targetWidth: 2000, targetHeight: 2000, enlargementLimit: 2,
  evidenceRoute: 'plain-background', refusalReason: 'not-separated; model-unsure', confidence: 0.87654,
  markEvidence: true, faceEvidence: false, holdReason: 'source-enlargement-required',
};

function shuffledKeys<T extends object>(value: T, seed: number): T {
  const entries = Object.entries(value);
  let s = seed;
  for (let i = entries.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [entries[i], entries[j]] = [entries[j]!, entries[i]!];
  }
  return Object.fromEntries(entries) as T;
}

describe('buildPhotoContext', () => {
  it('builds the record from plain values', () => {
    expect(buildPhotoContext(full)).toEqual({
      version: 1, native: { width: 800, height: 600 }, target: { width: 2000, height: 2000 }, enlargementLimit: 2,
      requiredScale: 3.333, exceedsEnlargementLimit: true, evidenceRoute: 'plain-background',
      refusalReason: 'not-separated', confidence: 0.877, markEvidence: true, faceEvidence: false,
      holdReason: 'source-enlargement-required',
    });
  });

  it('is deterministic for shuffled input key order', () => {
    const reference = JSON.stringify(buildPhotoContext(full));
    for (let seed = 1; seed <= 25; seed++) expect(JSON.stringify(buildPhotoContext(shuffledKeys(full, seed)))).toBe(reference);
  });

  it('leaves every optional field absent, not null, when there is no evidence', () => {
    const record = buildPhotoContext({ nativeWidth: 640, nativeHeight: 480 });
    expect(record).toEqual({ version: 1, native: { width: 640, height: 480 } });
    expect(Object.keys(record!).sort()).toEqual(['native', 'version']);
    expect(JSON.stringify(record)).not.toContain('null');
  });

  it('drops invalid values instead of storing them', () => {
    const record = buildPhotoContext({
      nativeWidth: 640, nativeHeight: 480, targetWidth: 0, targetHeight: 100, enlargementLimit: Number.NaN,
      evidenceRoute: 'Not A Route!', confidence: Number.POSITIVE_INFINITY,
    });
    expect(record).toEqual({ version: 1, native: { width: 640, height: 480 } });
    expect(buildPhotoContext({ nativeWidth: 0, nativeHeight: 480 })).toBeNull();
    expect(buildPhotoContext({ nativeWidth: 1.5, nativeHeight: 480 })).toBeNull();
  });

  it('maps unknown reasons to unknown and clamps confidence', () => {
    expect(buildPhotoContext({ nativeWidth: 10, nativeHeight: 10, holdReason: 'mark-overlaps', confidence: 1.4 }))
      .toEqual({ version: 1, native: { width: 10, height: 10 }, confidence: 1, holdReason: 'unknown' });
  });
});
