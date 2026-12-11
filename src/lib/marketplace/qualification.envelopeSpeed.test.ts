import { describe, expect, it, vi } from 'vitest';

import { dilate, erode } from './morphology';
import { estimateStudioSweepField, sampleStudioSweepAt, studioSweepCutout, type StudioSweepField } from './plainBackgroundCutout';
import { measureSourceObjectEnvelope, type SourceObjectEnvelope } from './qualification';
import { maskSanity } from './subject';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';

// Lane bs-envelopefast made `measureSourceObjectEnvelope` faster with exact-output changes only (one studio-sweep field for
// both arms, the fallback seed loop on typed arrays with the sweep sample skipped where the gradient already fails). The
// oracle below is main's function at 6c70623b17, copied verbatim; every synthetic cell must give a deep-equal envelope.

const calls = { field: 0, fieldReturned: [] as (StudioSweepField | null)[], cutoutSweepArgs: [] as unknown[], cutoutResults: [] as boolean[] };

vi.mock('./plainBackgroundCutout', async importOriginal => {
  const actual = await importOriginal<typeof import('./plainBackgroundCutout')>();
  return {
    ...actual,
    estimateStudioSweepField: (...args: Parameters<typeof actual.estimateStudioSweepField>) => {
      const field = actual.estimateStudioSweepField(...args);
      calls.field += 1;
      calls.fieldReturned.push(field);
      return field;
    },
    studioSweepCutout: (...args: Parameters<typeof actual.studioSweepCutout>) => {
      const result = args.length > 1 ? actual.studioSweepCutout(args[0], args[1]) : actual.studioSweepCutout(args[0]);
      calls.cutoutSweepArgs.push(args.length > 1 ? args[1] : undefined);
      calls.cutoutResults.push(result !== null);
      return result;
    },
  };
});

function mainMeasureSourceObjectEnvelope(source: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}): SourceObjectEnvelope | null {
  const { width, height, data } = source;
  if (width < 160 || height < 160 || data.length !== width * height * 4) return null;

  const sweepCutout = studioSweepCutout(source);
  if (sweepCutout) {
    const sanity = maskSanity(sweepCutout.alpha, { width, height });
    if (!sanity.sane || sanity.borderContact > 0.12) return null;
    const bounds = wholeProductBounds(sweepCutout.alpha, { width, height });
    if (!bounds) return null;
    let count = 0;
    for (let i = 0; i < sweepCutout.alpha.length; i += 1) {
      if (sweepCutout.alpha[i]! >= 128) count += 1;
    }
    return {
      coverage: count / sweepCutout.alpha.length,
      bbox: {
        x: bounds.x / width,
        y: bounds.y / height,
        width: bounds.width / width,
        height: bounds.height / height,
      },
      borderContact: sanity.borderContact,
    };
  }

  // Fallback for high-key sweeps with sharp borders where studioSweepCutout rejected multi-part scatter.
  const sweep = estimateStudioSweepField(source);
  if (!sweep) return null;
  const n = width * height;
  const bPix = new Float64Array(3);
  const fg = new Uint8Array(n);
  const span = Math.max(1, Math.min(4, Math.round(Math.min(width, height) / 320)));
  for (let y = 0; y < height; y += 1) {
    const yu = Math.max(0, y - span), yd = Math.min(height - 1, y + span);
    for (let x = 0; x < width; x += 1) {
      sampleStudioSweepAt(sweep, x, y, bPix);
      const i = y * width + x, p = i * 4;
      const xl = Math.max(0, x - span), xr = Math.min(width - 1, x + span);
      let diff = 0, grad = 0;
      for (let c = 0; c < 3; c += 1) {
        diff = Math.max(diff, Math.abs(data[p + c]! - bPix[c]!));
        const gx = Math.abs(data[(y * width + xr) * 4 + c]! - data[(y * width + xl) * 4 + c]!);
        const gy = Math.abs(data[(yd * width + x) * 4 + c]! - data[(yu * width + x) * 4 + c]!);
        grad = Math.max(grad, Math.hypot(gx, gy));
      }
      if (grad >= 7 && diff >= 5) fg[i] = 1;
    }
  }
  const closed = erode(dilate(fg, width, height, 3), width, height, 3);
  const exterior = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (idx: number): void => { if (!closed[idx] && !exterior[idx]) { exterior[idx] = 1; queue[tail++] = idx; } };
  for (let x = 0; x < width; x += 1) { seed(x); seed((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y += 1) { seed(y * width); seed(y * width + width - 1); }
  while (head < tail) {
    const idx = queue[head++]!, x = idx % width;
    if (x > 0) seed(idx - 1); if (x < width - 1) seed(idx + 1);
    if (idx >= width) seed(idx - width); if (idx < n - width) seed(idx + width);
  }
  const enclosedCount = n - tail;
  const coverage = enclosedCount / n;
  if (coverage < 0.01 || coverage > 0.85) return null;
  let minX = width, minY = height, maxX = -1, maxY = -1, borderHits = 0;
  const borderTotal = 2 * width + 2 * (height - 2);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (exterior[y * width + x]) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) borderHits += 1;
    }
  }
  const borderContact = borderHits / Math.max(1, borderTotal);
  if (borderContact > 0.12 || maxX < minX) return null;
  return {
    coverage,
    bbox: { x: minX / width, y: minY / height, width: (maxX - minX + 1) / width, height: (maxY - minY + 1) / height },
    borderContact,
  };
}

interface Source { readonly width: number; readonly height: number; readonly data: Uint8Array }

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Backdrop = 'white' | 'grey-shadow' | 'beige' | 'transparent' | 'edge' | 'clear';

/** A product ellipse on a lit sweep with gentle falloff and sensor noise. */
function productOnBackdrop(kind: Backdrop, width: number, height: number): Source {
  const data = new Uint8Array(width * height * 4);
  const rand = lcg(width * 31 + height * 7 + kind.length);
  const base = kind === 'grey-shadow' ? [200, 200, 202] : kind === 'beige' ? [228, 214, 190] : [248, 248, 247];
  const cx = kind === 'edge' ? width * 0.15 : width * 0.5, cy = height * 0.5, rx = width * 0.22, ry = height * 0.3;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const fall = 1 - 0.06 * (y / height) - 0.03 * Math.abs(x / width - 0.5);
      let rgb = base.map(v => v * fall);
      if (kind === 'grey-shadow') {
        const sx = x - (cx + rx * 0.4), sy = y - (cy + ry * 1.05);
        const shade = Math.exp(-(sx * sx) / (rx * rx) - (sy * sy) / (ry * ry * 0.05));
        rgb = rgb.map(v => v * (1 - 0.3 * shade));
      }
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const inside = dx * dx + dy * dy < 1;
      if (inside) {
        rgb = kind === 'clear'
          ? rgb.map((v, c) => v - 6 - (dx * dx + dy * dy > 0.85 ? 40 : 0) - c)
          : [60 + 80 * Math.abs(dy), 90, 140 - 40 * dx];
      }
      for (let c = 0; c < 3; c += 1) data[p + c] = Math.max(0, Math.min(255, Math.round(rgb[c]! + (rand() - 0.5) * 3)));
      data[p + 3] = kind === 'transparent' && !inside ? 0 : 255;
    }
  }
  return { width, height, data };
}

/** Many small parts on a high-key sweep: `studioSweepCutout` refuses the scatter, so the envelope takes its fallback. */
function scatterOnSweep(width: number, height: number, parts: number, size: number, outline: boolean): Source {
  const data = new Uint8Array(width * height * 4);
  const rand = lcg(parts * 7 + size);
  for (let i = 0; i < width * height; i += 1) data.set([247, 247, 246, 255], i * 4);
  for (let k = 0; k < parts; k += 1) {
    const x0 = Math.floor(width * 0.2 + rand() * width * 0.5), y0 = Math.floor(height * 0.2 + rand() * height * 0.5);
    const rgb = [Math.floor(rand() * 200), Math.floor(rand() * 200), Math.floor(rand() * 200)];
    for (let y = y0; y < Math.min(height, y0 + size); y += 1) {
      for (let x = x0; x < Math.min(width, x0 + size); x += 1) {
        const rim = x - x0 < 3 || y - y0 < 3 || x0 + size - x <= 3 || y0 + size - y <= 3;
        if (outline && !rim) continue;
        data.set(rgb, (y * width + x) * 4);
      }
    }
  }
  return { width, height, data };
}

function flat(width: number, height: number, rgb: readonly [number, number, number]): Source {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width, height, data };
}

/** A dark slab cut by the left and bottom frame edges. */
function touchingEdge(width: number, height: number): Source {
  const source = flat(width, height, [246, 246, 245]);
  for (let y = Math.floor(height * 0.4); y < height; y += 1) {
    for (let x = 0; x < Math.floor(width * 0.35); x += 1) source.data.set([40, 60, 90], (y * width + x) * 4);
  }
  return source;
}

const CELLS: readonly (readonly [string, () => Source])[] = [
  ['white sweep 480x360', () => productOnBackdrop('white', 480, 360)],
  ['grey sweep with cast shadow 480x360', () => productOnBackdrop('grey-shadow', 480, 360)],
  ['beige backdrop 480x360', () => productOnBackdrop('beige', 480, 360)],
  ['transparent source 480x360', () => productOnBackdrop('transparent', 480, 360)],
  ['product near the left edge 480x360', () => productOnBackdrop('edge', 480, 360)],
  ['clear container 480x360', () => productOnBackdrop('clear', 480, 360)],
  ['product cut by the frame 480x360', () => touchingEdge(480, 360)],
  ['scatter fallback 640x480', () => scatterOnSweep(640, 480, 20, 30, false)],
  ['outlined scatter fallback 640x480', () => scatterOnSweep(640, 480, 60, 16, true)],
  ['large-part scatter fallback 640x480', () => scatterOnSweep(640, 480, 15, 60, false)],
  ['all-backdrop frame 480x360', () => flat(480, 360, [247, 247, 246])],
  ['1xN', () => flat(1, 400, [247, 247, 246])],
  ['Nx1', () => flat(400, 1, [247, 247, 246])],
  ['white sweep at the harness working size 1500x1000', () => productOnBackdrop('white', 1500, 1000)],
  ['scatter fallback at the harness working size 1500x1000', () => scatterOnSweep(1500, 1000, 40, 40, false)],
];

describe('measureSourceObjectEnvelope speed work keeps every envelope', () => {
  it.each(CELLS)('%s: deep-equal to main', (_name, make) => {
    const source = make();
    const expected = mainMeasureSourceObjectEnvelope(source);
    const actual = measureSourceObjectEnvelope(source);
    expect(actual).toEqual(expected);
  });

  it('estimates the studio-sweep field once per call and hands that same field to the cutout and the fallback', () => {
    let fallbackCells = 0, fallbackEnvelopes = 0, sweepCells = 0;
    for (const [, make] of CELLS) {
      const source = make();
      if (source.width < 160 || source.height < 160) continue;
      calls.field = 0;
      calls.fieldReturned.length = 0;
      calls.cutoutSweepArgs.length = 0;
      calls.cutoutResults.length = 0;
      const envelope = measureSourceObjectEnvelope(source);
      expect(calls.field).toBe(1);
      expect(calls.cutoutSweepArgs).toHaveLength(1);
      expect(calls.cutoutSweepArgs[0]).toBe(calls.fieldReturned[0]);
      if (calls.cutoutResults[0]) sweepCells += 1;
      else if (calls.fieldReturned[0]) {
        // The rewritten fallback seed loop runs only here: a field exists and the sweep cutout refused it.
        fallbackCells += 1;
        if (envelope) fallbackEnvelopes += 1;
      }
    }
    expect(sweepCells).toBeGreaterThanOrEqual(4);
    expect(fallbackCells).toBeGreaterThanOrEqual(4);
    expect(fallbackEnvelopes).toBeGreaterThanOrEqual(3);
  });
});
