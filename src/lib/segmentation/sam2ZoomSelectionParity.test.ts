import { describe, expect, it } from 'vitest';
import { PROMPT_ZOOM_SOURCE_EDGE, zoomSourceFrame } from './sam2ZoomSelection';

// The previous implementation (per-pixel floor divisions, Float64 sums), kept as the reference.
function reference(frame: { width: number; height: number; rgba: Uint8Array }) {
  const scale = PROMPT_ZOOM_SOURCE_EDGE / Math.max(frame.width, frame.height);
  const width = Math.max(1, Math.round(frame.width * scale)), height = Math.max(1, Math.round(frame.height * scale));
  const rgba = new Uint8Array(width * height * 4);
  const sum = new Float64Array(width * 4), count = new Float64Array(width);
  for (let y = 0; y < height; y++) {
    const sy0 = Math.floor((y * frame.height) / height), sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * frame.height) / height));
    sum.fill(0); count.fill(0);
    for (let sy = sy0; sy < sy1; sy++) {
      for (let x = 0; x < width; x++) {
        const sx0 = Math.floor((x * frame.width) / width), sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * frame.width) / width));
        let p = (sy * frame.width + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++, p += 4) {
          sum[x * 4] += frame.rgba[p]!; sum[x * 4 + 1] += frame.rgba[p + 1]!; sum[x * 4 + 2] += frame.rgba[p + 2]!; sum[x * 4 + 3] += frame.rgba[p + 3]!;
        }
        count[x] += sx1 - sx0;
      }
    }
    for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) rgba[(y * width + x) * 4 + c] = Math.round(sum[x * 4 + c]! / count[x]!);
  }
  return { width, height, rgba };
}

describe('zoomSourceFrame parity', () => {
  it.each([[4000, 2500], [3500, 3333], [5000, 100]])('downscales %i x %i exactly as before', (width, height) => {
    const rgba = new Uint8Array(width * height * 4);
    let s = 99;
    for (let i = 0; i < rgba.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; rgba[i] = s >>> 24; }
    const frame = { width, height, rgba };
    const got = zoomSourceFrame(frame), want = reference(frame);
    expect([got.width, got.height]).toEqual([want.width, want.height]);
    expect(got.rgba).toEqual(want.rgba);
  });
});
