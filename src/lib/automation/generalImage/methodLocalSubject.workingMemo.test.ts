import { describe, expect, it } from 'vitest';
import { localMethodWorkingSource } from './methodLocalSubject';

function reference(source: { width: number; height: number; rgba: Uint8Array }, maxEdge = 768) {
  const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * source.height / height), y1 = Math.ceil((y + 1) * source.height / height);
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * source.width / width), x1 = Math.ceil((x + 1) * source.width / width);
      const sums = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) for (let c = 0; c < 4; c++) sums[c]! += source.rgba[(sy * source.width + sx) * 4 + c]!;
      const count = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = Math.round(sums[c]! / count);
    }
  }
  return { width, height, data };
}
function synth(w: number, h: number) {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 7 + (i >> 5) * 13) & 255;
  return { width: w, height: h, rgba };
}

describe('localMethodWorkingSource memo', () => {
  it('returns the same instance on repeat and bytes equal an uncached reference', () => {
    const src = synth(1000, 700);
    const a = localMethodWorkingSource(src), b = localMethodWorkingSource({ ...src });
    expect(b).toBe(a);
    const ref = reference(src);
    expect(a.width).toBe(ref.width); expect(a.height).toBe(ref.height);
    expect(Buffer.from(a.data).equals(Buffer.from(ref.data))).toBe(true);
  });
  it('keys different maxEdge separately', () => {
    const src = synth(1000, 700);
    const a = localMethodWorkingSource(src, 768), b = localMethodWorkingSource(src, 600);
    expect(b).not.toBe(a); expect(b.width).toBe(600);
    expect(localMethodWorkingSource(src, 600)).toBe(b);
  });
  it('recomputes after the source buffer is mutated in place', () => {
    const src = synth(1000, 700);
    const a = localMethodWorkingSource(src);
    src.rgba.fill(9);
    const b = localMethodWorkingSource(src);
    expect(b).not.toBe(a);
    expect(Buffer.from(b.data).equals(Buffer.from(reference(src).data))).toBe(true);
  });
  it('scale 1 still returns the source buffer', () => {
    const src = synth(100, 80);
    expect(localMethodWorkingSource(src).data).toBe(src.rgba);
  });
});
