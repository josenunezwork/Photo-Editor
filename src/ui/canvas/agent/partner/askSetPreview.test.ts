import { describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { KeptAskLook } from '@/ui/automation/agentRun/creative/partner/askSetLook';
import { previewAskSetLook } from './askSetPreview';

vi.mock('./askStarterThumbnails', () => ({ encodeAskStarterThumbnailUrl: () => 'data:image/png;base64,preview' }));
const linear = (value: number) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
const srgb = (value: number) => value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055;
function pixel(level: number) { const data = new Uint8Array(32 * 32 * 4); for (let i = 0; i < data.length; i += 4) data.set([level, level, level, 255], i); return { width: 32, height: 32, data }; }

describe('set previews', () => {
  it('measures styling before residual correction, and releases the sampler', () => {
    const before = createBlankDocument(4000, 3000);
    const dispose = vi.fn();
    const sample = vi.fn((document: typeof before) => {
      let value = 210 / 255;
      for (const layer of document.layers) for (const effect of layer.effects) {
        if (effect.type === 'invert-perceptual') value = 1 - value;
        if (effect.type === 'exposure') value = srgb(linear(value) * 2 ** Number(effect.params.exposure));
      }
      return pixel(Math.round(value * 255));
    });
    const renderer = { createDraftThumbnailSampler: () => ({ sample, dispose }) } as unknown as Compositor;
    const look: KeptAskLook = { name: 'Invert', sourceDocumentId: 'source', sourceLongEdge: 4000, operations: [{ kind: 'invert' }], target: analysePhotoStatistics(pixel(50).data)! };
    const result = previewAskSetLook(renderer, before, look, 'match');
    expect('after' in result).toBe(true);
    if (!('after' in result)) return;
    const final = sample(result.after).data[0]!;
    expect(Math.abs(final - 50)).toBeLessThanOrEqual(1);
    expect(result.operations.map(op => op.kind)).toEqual(['invert', 'exposure']);
    expect(dispose).toHaveBeenCalledOnce();
    expect(before.layers).toHaveLength(1);
  });
  it('releases GL scratch resources when compilation or readback fails', () => {
    const dispose = vi.fn();
    const renderer = { createDraftThumbnailSampler: () => ({ sample: () => { throw new Error('readback'); }, dispose }) } as unknown as Compositor;
    expect(() => previewAskSetLook(renderer, createBlankDocument(100, 100))).toThrow('readback');
    expect(dispose).toHaveBeenCalledOnce();
  });
});
