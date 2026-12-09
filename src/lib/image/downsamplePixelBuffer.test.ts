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
  it('keeps colour when one output pixel averages more than 66,052 opaque samples', () => {
    // 255 x 255 per sample overflows a 32-bit sum after 66,052 samples.
    const width = 70_000;
    const data = new Uint8Array(width * 4).fill(255);
    const out = downsamplePixelBuffer({ width, height: 1, data }, 1);
    expect(Array.from(out.data)).toEqual([255, 255, 255, 255]);
  });
  it('keeps the right-hand columns of a result wider than 65,536 pixels', () => {
    const width = 70_000;
    const data = new Uint8Array(width * 4).fill(255);
    const out = downsamplePixelBuffer({ width, height: 1, data }, 66_000);
    expect(out.width).toBe(66_000);
    expect(Array.from(out.data.subarray((out.width - 1) * 4))).toEqual([255, 255, 255, 255]);
    expect(out.data.every(value => value === 255)).toBe(true);
  });
});
