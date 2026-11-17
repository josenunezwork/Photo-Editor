import { expect, it } from 'vitest';
import { photoMeasurementSourceKey, reusablePhotoMeasurements } from './photoMeasurementCache';
import { measurePhoto } from './photoMeasurements';
import type { LibraryDocumentRef } from './types';

it('reuses matching evidence and invalidates a new file, replaced snapshot, resolution or version', () => {
  const ref: LibraryDocumentRef = { id: 'a', title: 'Photo', width: 96, height: 64, addedAt: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'one' } };
  const data = new Uint8Array(96 * 64 * 4).fill(128);
  const cache = { sourceKey: photoMeasurementSourceKey(ref), fileKey: 'file-1', evidence: measurePhoto({ width: 96, height: 64, data }) };
  expect(reusablePhotoMeasurements(cache, photoMeasurementSourceKey(ref), 'file-1')).toBe(true);
  expect(reusablePhotoMeasurements(cache, photoMeasurementSourceKey({ ...ref, title: 'Renamed' }), 'file-1')).toBe(true);
  for (const next of [{ ...ref, width: 48 }, { ...ref, revisionAtAdd: 2 }, { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'two' } }]) {
    expect(reusablePhotoMeasurements(cache, photoMeasurementSourceKey(next), 'file-1')).toBe(false);
  }
  expect(reusablePhotoMeasurements(cache, cache.sourceKey, 'file-2')).toBe(false);
  expect(reusablePhotoMeasurements(undefined, cache.sourceKey, cache.fileKey)).toBe(false);
});
