import { describe, expect, it } from 'vitest';

import {
  BoundedRegionPixelOpIntegrityError,
  boundedRegionReadbackMatches,
  commitBoundedRegionPixelOpTransaction,
} from './boundedRegionPixelOpTransaction';

const original = { width: 2, height: 1, data: Uint8Array.from([19, 23, 29, 31, 37, 41, 43, 47]) };
const expected = { width: 2, height: 1, data: Uint8Array.from([3, 5, 7, 255, 11, 13, 17, 255]) };
const witness = { documentId: 'doc-1', revision: 8 };

function transaction(overrides: Partial<Parameters<typeof commitBoundedRegionPixelOpTransaction>[0]> = {}) {
  return {
    backupId: 'backup',
    finalId: 'final',
    layerId: 'layer-1',
    expectedDocumentId: 'doc-1',
    expectedRevision: 8,
    original,
    expected,
    copyLayer: () => true,
    uploadReplaceRegion: () => true,
    readbackRegion: () => expected,
    restoreLayer: () => true,
    disposeBackup: () => undefined,
    commit: () => witness,
    ...overrides,
  };
}

describe('bounded regional pixel operation transaction', () => {
  it('requires an exact tightly packed regional readback', () => {
    expect(boundedRegionReadbackMatches(expected, expected)).toBe(true);
    expect(boundedRegionReadbackMatches(expected, { ...expected, data: Uint8Array.from([...expected.data.slice(0, 7), 254]) })).toBe(false);
    expect(boundedRegionReadbackMatches(expected, { ...expected, width: 1 })).toBe(false);
    expect(boundedRegionReadbackMatches(expected, null)).toBe(false);
  });

  it('retains the checked backup and final snapshot only after exact regional publication', () => {
    const copies: string[] = [];
    expect(commitBoundedRegionPixelOpTransaction(transaction({
      copyLayer: (source, target) => { copies.push(`${source}:${target}`); return true; },
    }))).toEqual(witness);
    expect(copies).toEqual(['layer-1:backup', 'layer-1:final']);
  });

  it.each([
    ['rejected regional upload', transaction({ uploadReplaceRegion: () => false })],
    ['mismatched regional readback', transaction({ readbackRegion: () => original })],
    ['failed final snapshot', transaction({ copyLayer: (_source, target) => target !== 'final' })],
    ['failed commit', transaction({ commit: () => null })],
  ])('restores exact original regional bytes after %s', (_name, value) => {
    const calls: string[] = [];
    let live = original;
    let readbacks = 0;
    const failing = {
      ...value,
      uploadReplaceRegion: () => {
        calls.push('upload');
        if (!value.uploadReplaceRegion()) return false;
        live = expected;
        return true;
      },
      // The first readback is the post-upload verification. Later readbacks
      // prove rollback, so they must observe the restored bytes.
      readbackRegion: () => {
        readbacks += 1;
        return value.readbackRegion() === original && readbacks === 1 ? original : live;
      },
      restoreLayer: () => { calls.push('restore'); live = original; return true; },
      disposeBackup: (id: string) => calls.push(`dispose:${id}`),
    };
    expect(() => commitBoundedRegionPixelOpTransaction(failing)).toThrow();
    expect(live).toBe(original);
    expect(calls).toContain('restore');
    expect(calls).toContain('dispose:backup');
  });

  it('reports rollback uncertainty distinctly after an applied region cannot be restored', () => {
    expect(() => commitBoundedRegionPixelOpTransaction(transaction({
      readbackRegion: () => original,
      restoreLayer: () => false,
    }))).toThrow(BoundedRegionPixelOpIntegrityError);
  });

  it('does not touch history-owned resources after a mismatched post-publication witness', () => {
    const calls: string[] = [];
    expect(() => commitBoundedRegionPixelOpTransaction(transaction({
      commit: () => ({ documentId: 'different', revision: 99 }),
      restoreLayer: () => { calls.push('restore'); return true; },
      disposeBackup: (id) => calls.push(`dispose:${id}`),
    }))).toThrow('commit state is uncertain');
    expect(calls).toEqual([]);
  });
});
