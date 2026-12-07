import { describe, expect, it } from 'vitest';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { downsamplePixelBuffer as reExported } from '@/lib/library/projectDocuments';

describe('downsamplePixelBuffer leaf', () => {
  it('is the same function projectDocuments re-exports', () => {
    expect(reExported).toBe(downsamplePixelBuffer);
  });
  it('averages alpha-weighted and never upscales', () => {
    const data = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const out = downsamplePixelBuffer({ width: 4, height: 1, data }, 2);
    expect(out.width).toBe(2);
    expect(Array.from(out.data.slice(0, 4))).toEqual([255, 0, 0, 128]);
    const same = downsamplePixelBuffer({ width: 4, height: 1, data }, 100);
    expect(same.data).toEqual(data);
    expect(same.data).not.toBe(data);
  });
});
