import { describe, expect, it } from 'vitest';
import { PROMPT_OBJECT_INPUT_SIZE, PROMPT_OBJECT_MEAN, PROMPT_OBJECT_STD, preprocessForPromptObject } from './promptObjectModel';
import { SALIENT_OBJECT_SIZE, preprocessForSalientObject } from './salientObjectModel';

// The previous implementation (a full-width Float64 accumulator), kept as the reference the faster one must match.
function referenceAreaSums(rgba: Uint8Array, width: number, height: number, size: number, finish: (r: number, g: number, b: number, n: number, i: number, c: [number, number, number]) => void): void {
  const span = (count: number, source: number) => {
    const start = new Int32Array(count), end = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i * source) / count, b = ((i + 1) * source) / count;
      start[i] = Math.min(source - 1, Math.floor(a));
      end[i] = Math.max(start[i]! + 1, Math.min(source, Math.ceil(b)));
    }
    return { start, end };
  };
  const columns = span(size, width), rows = span(size, height);
  const rowSum = new Float64Array(width * 3);
  for (let y = 0; y < size; y++) {
    rowSum.fill(0);
    const y0 = rows.start[y]!, y1 = rows.end[y]!;
    for (let sy = y0; sy < y1; sy++) {
      let p = sy * width * 4;
      for (let x = 0; x < width; x++, p += 4) { rowSum[x * 3] += rgba[p]!; rowSum[x * 3 + 1] += rgba[p + 1]!; rowSum[x * 3 + 2] += rgba[p + 2]!; }
    }
    for (let x = 0; x < size; x++) {
      const x0 = columns.start[x]!, x1 = columns.end[x]!;
      let r = 0, g = 0, b = 0;
      for (let sx = x0; sx < x1; sx++) { r += rowSum[sx * 3]!; g += rowSum[sx * 3 + 1]!; b += rowSum[sx * 3 + 2]!; }
      finish(r, g, b, (x1 - x0) * (y1 - y0), y * size + x, [0, 0, 0]);
    }
  }
}

function noise(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  let s = 12345;
  for (let i = 0; i < rgba.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; rgba[i] = s >>> 24; }
  return rgba;
}

const SIZES: readonly (readonly [number, number])[] = [[1500, 1100], [300, 200]];

describe('preprocess parity with the previous accumulator', () => {
  it.each(SIZES)('SAM input %i x %i is identical', (width, height) => {
    const rgba = noise(width, height);
    const got = preprocessForPromptObject(rgba, width, height);
    const plane = PROMPT_OBJECT_INPUT_SIZE ** 2, want = new Float32Array(3 * plane);
    const scale = PROMPT_OBJECT_STD.map(v => 1 / (255 * v)), off = PROMPT_OBJECT_MEAN.map((m, c) => m / PROMPT_OBJECT_STD[c]!);
    referenceAreaSums(rgba, width, height, PROMPT_OBJECT_INPUT_SIZE, (r, g, b, count, i) => {
      const n = 1 / count;
      want[i] = r * n * scale[0]! - off[0]!; want[plane + i] = g * n * scale[1]! - off[1]!; want[2 * plane + i] = b * n * scale[2]! - off[2]!;
    });
    expect(got).toEqual(want);
  });

  it.each(SIZES)('salient input %i x %i is identical', (width, height) => {
    const rgba = noise(width, height);
    const got = preprocessForSalientObject(rgba, width, height);
    const plane = SALIENT_OBJECT_SIZE ** 2, want = new Float32Array(3 * plane);
    referenceAreaSums(rgba, width, height, SALIENT_OBJECT_SIZE, (r, g, b, count, i) => {
      const scale = 1 / (255 * count);
      want[i] = r * scale - 0.5; want[plane + i] = g * scale - 0.5; want[2 * plane + i] = b * scale - 0.5;
    });
    expect(got).toEqual(want);
  });
});
