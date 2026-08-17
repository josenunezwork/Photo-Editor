import { describe, expect, it } from 'vitest';

import { rawTileGlY, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { BoundedRegionPixelOpIntegrityError, boundedRegionReadbackMatches, commitBoundedRegionPixelOpTransaction } from './boundedRegionPixelOpTransaction';

const original = { width: 2, height: 1, data: Uint8Array.from([19, 23, 29, 31, 37, 41, 43, 47]) };
const expected = { width: 2, height: 1, data: Uint8Array.from([3, 5, 7, 255, 11, 13, 17, 255]) };
const witness = { documentId: 'doc-1', revision: 8 };
const rects = [{ x: 0, y: 0, width: 2, height: 1 }] as const;
function tile(value: number): RawTextureTileSnapshot { return { role: 'resource-color', storage: 'rgba16f-float32', x: 0, y: 0, width: 2, height: 1, glY: rawTileGlY(1, 0, 1), data: new Float32Array(8).fill(value) }; }

function transaction(overrides: Partial<Parameters<typeof commitBoundedRegionPixelOpTransaction>[0]> = {}) {
  let live = tile(1);
  return {
    expectedDocumentId: 'doc-1', expectedRevision: 8, original, expected, rects,
    captureTiles: () => [live], uploadReplaceRegion: () => { live = tile(2); return true; }, readbackRegion: () => live.data[0] === 2 ? expected : original,
    restoreTilesChecked: (desired: readonly RawTextureTileSnapshot[]) => { live = desired[0]!; }, commit: () => witness,
    ...overrides,
  };
}

describe('bounded regional pixel operation transaction', () => {
  it('requires an exact tightly packed regional readback', () => {
    expect(boundedRegionReadbackMatches(expected, expected)).toBe(true);
    expect(boundedRegionReadbackMatches(expected, { ...expected, data: Uint8Array.from([...expected.data.slice(0, 7), 254]) })).toBe(false);
  });

  it('retains a tile pair, never full-layer backup/final resources', () => {
    const captured: RawTextureTileSnapshot[][] = [];
    commitBoundedRegionPixelOpTransaction(transaction({ captureTiles: () => { const value = captured.length === 0 ? tile(1) : tile(2); captured.push([value]); return [value]; } }));
    expect(captured).toHaveLength(2);
  });

  it('restores the exact pre-upload tiles after a normal failed publication', () => {
    let restored = false;
    expect(() => commitBoundedRegionPixelOpTransaction(transaction({ commit: () => null, restoreTilesChecked: () => { restored = true; } }))).toThrow('confirm');
    expect(restored).toBe(true);
  });

  it('quarantines an unprovable rollback', () => {
    expect(() => commitBoundedRegionPixelOpTransaction(transaction({ readbackRegion: () => original, restoreTilesChecked: () => { throw new Error('context lost'); } }))).toThrow(BoundedRegionPixelOpIntegrityError);
  });

  it('does not attempt rollback after a published witness proves the wrong revision', () => {
    let restored = false;
    expect(() => commitBoundedRegionPixelOpTransaction(transaction({ commit: () => ({ documentId: 'other', revision: 9 }), restoreTilesChecked: () => { restored = true; } }))).toThrow('commit state is uncertain');
    expect(restored).toBe(false);
  });
});
