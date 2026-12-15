// Guards the allocation-free `findEnclosedBackdrop` (explicit neighbour checks, one Int32 plane for queue and stack,
// sweep rows read once per row): its mask must equal, byte for byte, the plain search kept below as the reference, which follows later rule changes.
import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField, sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { ENCLOSED_GAP_MIN_SHARE, findEnclosedBackdrop, frameRenderHelpersForTest } from './subjectBackgroundFill';

const ENCLOSED_BACKDROP_CONTRAST = 0.75;
const ENCLOSED_BACKDROP_OPEN = 0.1;

/** The search as it was before this change (array literal per neighbour, `number[]` stack, sampler call per pixel). */
function referenceEnclosedBackdrop(input: {
  readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly subjectAlpha: Uint8Array; readonly sweep: StudioSweepField; readonly reach: number;
}): Uint8Array | null {
  const { width, height, rgba, subjectAlpha, sweep, reach } = input;
  const n = width * height;
  const diff = new Uint8Array(n), label = new Int32Array(n), dist = new Uint8Array(n).fill(255);
  const bPix = new Float64Array(3);
  const sxScale = sweep.width / width, syScale = sweep.height / height;
  const queue = new Int32Array(n);
  let tail = 0;
  for (let y = 0; y < height; y += 1) {
    const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (subjectAlpha[i]! < 200) { diff[i] = 255; continue; }
      sampleStudioSweepAt(sweep, Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale)), wy, bPix);
      let d = 0;
      for (let c = 0; c < 3; c += 1) d = Math.max(d, Math.abs(rgba[i * 4 + c]! - bPix[c]!));
      diff[i] = Math.min(254, Math.round(d));
    }
  }
  // Label each close-matching patch, then walk outward `reach` pixels carrying the label, past the soft edge.
  let labels = 0;
  const stack: number[] = [];
  for (let seed = 0; seed < n; seed += 1) {
    if (label[seed] || diff[seed]! > sweep.sweepThreshold) continue;
    labels += 1;
    label[seed] = labels;
    stack.push(seed);
    while (stack.length) {
      const i = stack.pop()!;
      dist[i] = 0;
      queue[tail++] = i;
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= n || label[j] || diff[j]! > sweep.sweepThreshold) continue;
        label[j] = labels;
        stack.push(j);
      }
    }
  }
  if (!labels) return null;
  const ring = new Uint32Array(labels + 1), open = new Uint32Array(labels + 1), product = new Uint32Array(labels + 1), size = new Uint32Array(labels + 1);
  const productArea = subjectAlpha.reduce((sum, a) => sum + (a >= 200 ? 1 : 0), 0);
  for (let i = 0; i < tail; i += 1) size[label[queue[i]!]!]! += 1;
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head]!, step = dist[i]!;
    if (step === reach) {
      ring[label[i]!]! += 1;
      if (diff[i] === 255) open[label[i]!]! += 1;
      else if (diff[i]! > sweep.sweepThreshold + 24) product[label[i]!]! += 1;
      continue;
    }
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= n || dist[j] !== 255) continue;
      dist[j] = step + 1;
      label[j] = label[i]!;
      queue[tail++] = j;
    }
  }
  // `diff` is not read again, so the result mask reuses it instead of a fifth plane.
  const gap = new Uint8Array(labels + 1);
  for (let l = 1; l <= labels; l += 1) {
    if (!ring[l] || size[l]! < productArea * ENCLOSED_GAP_MIN_SHARE || open[l]! > ring[l]! * ENCLOSED_BACKDROP_OPEN
      || product[l]! < ring[l]! * ENCLOSED_BACKDROP_CONTRAST) continue;
    const islands = frameRenderHelpersForTest.islandsWithin(width, height, i => label[i] === l && dist[i] === 0);
    if (islands.length > size[l]! * 0.01) continue;
    gap[l] = 1;
    for (const i of islands) { label[i] = l; dist[i] = 0; }
  }
  const enclosed = diff.fill(0);
  let any = false;
  for (let i = 0; i < n; i += 1) {
    const l = label[i]!;
    if (!l || dist[i] === 255 || !gap[l]) continue;
    enclosed[i] = dist[i] === 0 ? 2 : 1;
    any = true;
  }
  return any ? enclosed : null;
}

interface Scene { readonly name: string; readonly width: number; readonly height: number; readonly pale: boolean;
  readonly handle: boolean; readonly hole: boolean; readonly shade: number }

/** A studio sweep with a body; optionally a handle loop and an interior hole the matte closed over, and floor shade. */
function scene(s: Scene) {
  const { width, height } = s;
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const cx = width * 0.42, cy = height * 0.5, rx = width * 0.22, ry = height * 0.3;
  const hx = cx + rx, hOuter = ry * 0.5, hInner = ry * 0.3;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const sweep = 228 + Math.round(14 * (y / height));
      const body = Math.min(1 - Math.abs(x - cx) / rx, 1 - Math.abs(y - cy) / ry) * Math.min(rx, ry) / 1.5;
      const hr = Math.hypot(x - hx, y - cy);
      const handle = s.handle && x > hx - rx * 0.1 ? Math.min(hOuter - hr, hr - hInner) / 1.5 : -Infinity;
      const inHole = s.hole && Math.hypot(x - cx, y - cy) < Math.min(rx, ry) * 0.3;
      const a = inHole ? 0 : Math.max(0, Math.min(1, Math.max(body, handle) + 0.5));
      const footY = cy + ry;
      const shade = s.shade && y > footY && y < footY + height * 0.08 && Math.abs(x - cx) < rx ? s.shade * (1 - (y - footY) / (height * 0.08)) : 0;
      const bg = sweep - shade;
      const fg = s.pale ? [226 + (x & 3), 227 + (y & 3), 229] : [120 + ((x * 3) & 31), 60 + ((y * 5) & 31), 50];
      for (let c = 0; c < 3; c += 1) rgba[p + c] = Math.round(a * fg[c]! + (1 - a) * bg);
      rgba[p + 3] = 255;
      const closed = (s.handle && hr < hOuter && x > hx - rx * 0.1) || (inHole && body > 0);
      subjectAlpha[i] = closed ? 255 : Math.round(a * 255);
    }
  }
  return { width, height, rgba, subjectAlpha };
}

const SCENES: readonly Scene[] = [
  { name: 'handle loop', width: 240, height: 180, pale: false, handle: true, hole: false, shade: 0 },
  { name: 'enclosed backdrop hole', width: 211, height: 197, pale: false, handle: false, hole: true, shade: 0 },
  { name: 'shadowed sweep', width: 257, height: 163, pale: false, handle: true, hole: true, shade: 30 },
  { name: 'white on white', width: 233, height: 171, pale: true, handle: true, hole: false, shade: 12 },
  { name: 'white on white, odd size', width: 199, height: 161, pale: true, handle: false, hole: true, shade: 0 },
  { name: 'odd size, all features', width: 173, height: 251, pale: false, handle: true, hole: true, shade: 18 },
];

describe('findEnclosedBackdrop without per-pixel allocation', () => {
  let nonNull = 0;
  for (const s of SCENES) {
    for (const reach of [3, 7]) {
      it(`matches the reference byte for byte: ${s.name}, reach ${reach}`, () => {
        const source = scene(s);
        const sweep = estimateStudioSweepField({ width: source.width, height: source.height, data: source.rgba }) as StudioSweepField | null;
        expect(sweep).not.toBeNull();
        const expected = referenceEnclosedBackdrop({ ...source, sweep: sweep!, reach });
        const actual = findEnclosedBackdrop({ ...source, sweep: sweep!, reach });
        if (expected === null) { expect(actual).toBeNull(); return; }
        nonNull += 1;
        expect(actual).not.toBeNull();
        expect(Buffer.from(actual!).equals(Buffer.from(expected))).toBe(true);
      });
    }
  }
  it('reached the flood and returned a mask on several scenes', () => {
    expect(nonNull).toBeGreaterThanOrEqual(3);
  });
});
