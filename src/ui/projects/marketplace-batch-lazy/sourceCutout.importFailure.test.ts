import { describe, expect, it, vi } from 'vitest';
import { cutoutMarketplaceInput, MarketplaceSubjectNotFound } from './sourceCutout';
import type { MarketplaceInputItem } from './marketplaceRun';

vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => { throw new Error('chunk unavailable'); });

function item(busy = false): MarketplaceInputItem {
  const width = 80, height = 80, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const subject = x >= 22 && x < 58 && y >= 15 && y < 65;
    rgba.set([...(subject ? [180, 30, 50] : busy && (x + y) % 2 ? [30, 180, 70] : [255, 255, 255]), 255], (y * width + x) * 4);
  }
  return { id: 'source', name: 'Photo', path: 'Photo', origin: 'file', async load() { return { kind: 'pixels', width, height, rgba }; } };
}

describe('marketplace recovery from an unavailable segmentation chunk', () => {
  it('still extracts a valid plain-background subject', async () => {
    const result = await cutoutMarketplaceInput(item(), new AbortController().signal, vi.fn());
    expect(result.preview.type).toBe('image/png');
    expect(result.item.identity).toBeUndefined();
  });
  it('retains the unchanged busy source for review', async () => {
    const source = item(true);
    try {
      await cutoutMarketplaceInput(source, new AbortController().signal, vi.fn());
      throw new Error('Expected a subject refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(MarketplaceSubjectNotFound);
      if (!(error instanceof MarketplaceSubjectNotFound)) throw error;
      expect(await error.item.load(new AbortController().signal)).toEqual(await source.load(new AbortController().signal));
    }
  });
  it('never converts cancellation into a fallback success', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(cutoutMarketplaceInput(item(), controller.signal, vi.fn())).rejects.toThrow();
  });
});
