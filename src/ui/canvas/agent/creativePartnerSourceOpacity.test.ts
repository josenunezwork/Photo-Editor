import { describe, expect, it, vi } from 'vitest';
import type { Compositor, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { creativePartnerRawSourceIsOpaqueV1 } from './creativePartnerSourceOpacity';

function fixture(storage: 'rgba8' | 'rgba16f-float32' = 'rgba8') {
  const width = 2049, height = 1537;
  const state = { current: true, resident: true };
  const capture = vi.fn((_layer: string, _kind: string, _source: string, rects: readonly { x: number; y: number; width: number; height: number }[]) => {
    const rect = rects[0]!;
    const data = storage === 'rgba8' ? new Uint8Array(rect.width * rect.height * 4) : new Float32Array(rect.width * rect.height * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = storage === 'rgba8' ? 255 : 1;
    return [{ ...rect, role: 'resource-color', storage, glY: height - rect.y - rect.height, data }] as RawTextureTileSnapshot[];
  });
  const input = { width, height, layerId: 'source', witness: {} as LayerResourceResidencyWitnessV1,
    renderer: { captureDrawableTiles: capture, layerResourceWitnessMatches: () => state.resident } as Pick<Compositor, 'captureDrawableTiles' | 'layerResourceWitnessMatches'>,
    isCurrent: () => state.current };
  return { input, state, capture };
}

describe('large raw source opacity', () => {
  it.each(['rgba8', 'rgba16f-float32'] as const)('covers every raw pixel in bounded %s tiles', async storage => {
    const { input, capture } = fixture(storage);
    expect(await creativePartnerRawSourceIsOpaqueV1(input)).toBe(true);
    expect(capture).toHaveBeenCalledTimes(6);
    const rects = capture.mock.calls.map(call => call[3][0]!);
    expect(rects.reduce((sum, rect) => sum + rect.width * rect.height, 0)).toBe(input.width * input.height);
    expect(rects.every(rect => rect.width <= 1024 && rect.height <= 1024)).toBe(true);
    expect(rects.map(rect => [rect.x, rect.y])).toEqual([[0, 0], [1024, 0], [2048, 0], [0, 1024], [1024, 1024], [2048, 1024]]);
  });
  it.each(['alpha', 'nonfinite', 'missing', 'short', 'geometry', 'storage'] as const)('refuses %s raw evidence', async fault => {
    const { input, capture } = fixture('rgba16f-float32');
    const original = capture.getMockImplementation()!;
    capture.mockImplementation((...args) => {
      const tiles = original(...args); const tile = tiles[0]!;
      if (fault === 'alpha') tile.data[3] = 0;
      if (fault === 'nonfinite') tile.data[0] = NaN;
      if (fault === 'missing') return [];
      if (fault === 'short') return [{ ...tile, data: tile.data.subarray(0, 4) }];
      if (fault === 'geometry') return [{ ...tile, glY: tile.glY + 1 }];
      if (fault === 'storage') return [{ ...tile, storage: 'r16f-half' }];
      return tiles;
    });
    expect(await creativePartnerRawSourceIsOpaqueV1(input)).toBe(false);
  });
  it.each(['current', 'resident'] as const)('refuses a changed %s witness after a read', async key => {
    const { input, capture, state } = fixture();
    const original = capture.getMockImplementation()!;
    capture.mockImplementation((...args) => { const tiles = original(...args); state[key] = false; return tiles; });
    expect(await creativePartnerRawSourceIsOpaqueV1(input)).toBe(false);
  });
  it('refuses exceptions and invalid dimensions', async () => {
    const { input, capture } = fixture();
    capture.mockImplementation(() => { throw new Error('lost texture'); });
    expect(await creativePartnerRawSourceIsOpaqueV1(input)).toBe(false);
    expect(await creativePartnerRawSourceIsOpaqueV1({ ...input, width: Infinity })).toBe(false);
  });
});
