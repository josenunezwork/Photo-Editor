import { describe, expect, it, vi } from 'vitest';
import { inspectSeriesDraftStorageValueV1, seriesDraftStorageMayCollectV1 } from './seriesPersistence';

const envelope = () => ({ storageVersion: 1, id: 'draft-a', projectId: 'project-a', updatedAt: 100,
  retiredAt: null as number | null, payload: { version: 'not-yet-admitted', note: 'Inert metadata.' } });

describe('series storage compatibility without payload hydration', () => {
  it('returns only lifecycle/size metadata and preserves unknown payload interpretation', () => {
    const result = inspectSeriesDraftStorageValueV1(envelope());
    expect(result).toMatchObject({ id: 'draft-a', projectId: 'project-a', retiredAt: null });
    expect(result?.bytes).toBeGreaterThan(0);
    expect(result).not.toHaveProperty('payload');
    expect(result).not.toHaveProperty('executionAuthority');
  });

  it('refuses opaque values, credentials, oversized records, unknown envelope fields and accessor records', () => {
    for (const payload of [new Uint8Array(3), { note: 'Bearer credential' }, { apiKey: 'abc' },
      { note: 'safe note '.repeat(30_000) }, { value: Infinity }]) {
      expect(inspectSeriesDraftStorageValueV1({ ...envelope(), payload })).toBeNull();
    }
    expect(inspectSeriesDraftStorageValueV1({ ...envelope(), grant: true })).toBeNull();
    const read = vi.fn(() => 1);
    const value = Object.defineProperty(envelope(), 'storageVersion', { get: read, enumerable: true });
    expect(inspectSeriesDraftStorageValueV1(value)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('requires explicit retirement and a valid finite elapsed retention interval', () => {
    expect(seriesDraftStorageMayCollectV1(envelope(), 1_000, 100)).toBe(false);
    const retired = { ...envelope(), retiredAt: 100 };
    expect(seriesDraftStorageMayCollectV1(retired, 200, 100)).toBe(false);
    expect(seriesDraftStorageMayCollectV1(retired, 201, 100)).toBe(true);
    for (const [now, retention] of [[NaN, 100], [Infinity, 100], [201, -1], [201, NaN], [99, 100]]) {
      expect(seriesDraftStorageMayCollectV1(retired, now, retention)).toBe(false);
    }
    expect(seriesDraftStorageMayCollectV1({ ...retired, storageVersion: 2 }, 1_000, 100)).toBe(false);
    expect(seriesDraftStorageMayCollectV1({ ...retired, retiredAt: 101 }, 1_000, 100)).toBe(false);
  });
});
