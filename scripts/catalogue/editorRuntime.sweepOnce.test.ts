import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { dilate, erode } from '@/lib/marketplace/morphology';
import {
  estimateStudioSweepField, resetStudioSweepMemoryForTests, sampleStudioSweepAt, studioSweepCutout, type StudioSweepField,
} from '@/lib/marketplace/plainBackgroundCutout';
import { measureSourceObjectEnvelope, type SourceObjectEnvelope } from '@/lib/marketplace/qualification';
import { maskSanity } from '@/lib/marketplace/subject';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { measureWorkingSweepAndEnvelope } from './editorRuntime';

// Lane bs-sweeponce: Prepare's analyze measures the studio-sweep field on the working raster and hands it to
// `measureSourceObjectEnvelope`, which used to look the same field up again on the same bytes. The oracle below is
// main's function at 53b642cce7, copied verbatim; every synthetic cell must give a deep-equal envelope with and
// without the passed field, and the analyze helper must reach the field and the sweep cutout once per photo.

const calls = { field: 0, fieldReturned: [] as (StudioSweepField | null)[], cutoutSweepArgs: [] as unknown[] };
let counting = false;

vi.mock('@/lib/marketplace/plainBackgroundCutout', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/marketplace/plainBackgroundCutout')>();
  return {
    ...actual,
    estimateStudioSweepField: (...args: Parameters<typeof actual.estimateStudioSweepField>) => {
      const field = actual.estimateStudioSweepField(...args);
      if (counting) { calls.field += 1; calls.fieldReturned.push(field); }
      return field;
    },
    studioSweepCutout: (...args: Parameters<typeof actual.studioSweepCutout>) => {
      if (counting) calls.cutoutSweepArgs.push(args.length > 1 ? args[1] : undefined);
      return args.length > 1 ? actual.studioSweepCutout(args[0], args[1]) : actual.studioSweepCutout(args[0]);
    },
  };
});

function count<T>(run: () => T): T {
  calls.field = 0; calls.fieldReturned.length = 0; calls.cutoutSweepArgs.length = 0;
  counting = true;
  try { return run(); } finally { counting = false; }
}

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
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

type Backdrop = 'white' | 'grey-shadow' | 'transparent' | 'edge' | 'busy';

/** A product ellipse on a lit sweep with gentle falloff and sensor noise (or on a busy, non-sweep backdrop). */
function productOnBackdrop(kind: Backdrop, width: number, height: number): Source {
  const data = new Uint8Array(width * height * 4);
  const rand = lcg(width * 31 + height * 7 + kind.length);
  const base = kind === 'grey-shadow' ? [200, 200, 202] : [248, 248, 247];
  const cx = kind === 'edge' ? width * 0.15 : width * 0.5, cy = height * 0.5, rx = width * 0.22, ry = height * 0.3;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const fall = 1 - 0.06 * (y / height) - 0.03 * Math.abs(x / width - 0.5);
      let rgb = kind === 'busy' ? [rand() * 255, rand() * 255, rand() * 255] : base.map(v => v * fall);
      if (kind === 'grey-shadow') {
        const sx = x - (cx + rx * 0.4), sy = y - (cy + ry * 1.05);
        const shade = Math.exp(-(sx * sx) / (rx * rx) - (sy * sy) / (ry * ry * 0.05));
        rgb = rgb.map(v => v * (1 - 0.3 * shade));
      }
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const inside = dx * dx + dy * dy < 1;
      if (inside) rgb = [60 + 80 * Math.abs(dy), 90, 140 - 40 * dx];
      for (let c = 0; c < 3; c += 1) data[p + c] = Math.max(0, Math.min(255, Math.round(rgb[c]! + (rand() - 0.5) * 3)));
      data[p + 3] = kind === 'transparent' && !inside ? 0 : 255;
    }
  }
  return { width, height, data };
}

/** Many small parts on a high-key sweep: `studioSweepCutout` refuses the scatter, so the envelope takes its fallback. */
function scatterOnSweep(width: number, height: number, parts: number, size: number): Source {
  const data = new Uint8Array(width * height * 4);
  const rand = lcg(parts * 7 + size);
  for (let i = 0; i < width * height; i += 1) data.set([247, 247, 246, 255], i * 4);
  for (let k = 0; k < parts; k += 1) {
    const x0 = Math.floor(width * 0.2 + rand() * width * 0.5), y0 = Math.floor(height * 0.2 + rand() * height * 0.5);
    const rgb = [Math.floor(rand() * 200), Math.floor(rand() * 200), Math.floor(rand() * 200)];
    for (let y = y0; y < Math.min(height, y0 + size); y += 1) {
      for (let x = x0; x < Math.min(width, x0 + size); x += 1) data.set(rgb, (y * width + x) * 4);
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
function touchingFrame(width: number, height: number): Source {
  const source = flat(width, height, [246, 246, 245]);
  for (let y = Math.floor(height * 0.4); y < height; y += 1) {
    for (let x = 0; x < Math.floor(width * 0.35); x += 1) source.data.set([40, 60, 90], (y * width + x) * 4);
  }
  return source;
}

const CELLS: readonly (readonly [string, () => Source])[] = [
  ['white sweep 480x360', () => productOnBackdrop('white', 480, 360)],
  ['grey sweep with cast shadow 480x360', () => productOnBackdrop('grey-shadow', 480, 360)],
  ['product near the left edge 480x360', () => productOnBackdrop('edge', 480, 360)],
  ['product cut by the frame 480x360', () => touchingFrame(480, 360)],
  ['busy background 480x360', () => productOnBackdrop('busy', 480, 360)],
  ['transparent source 480x360', () => productOnBackdrop('transparent', 480, 360)],
  ['scatter fallback 640x480', () => scatterOnSweep(640, 480, 20, 30)],
  ['all-backdrop frame 480x360', () => flat(480, 360, [247, 247, 246])],
  ['1xN', () => flat(1, 400, [247, 247, 246])],
  ['Nx1', () => flat(400, 1, [247, 247, 246])],
  ['white sweep at the working size 1500x1000', () => productOnBackdrop('white', 1500, 1000)],
];

beforeEach(() => resetStudioSweepMemoryForTests());

describe('measureSourceObjectEnvelope with a passed studio-sweep field', () => {
  it.each(CELLS)('%s: deep-equal to main with and without the passed field', (_name, make) => {
    const source = make();
    const expected = mainMeasureSourceObjectEnvelope(source);
    resetStudioSweepMemoryForTests();
    expect(measureSourceObjectEnvelope(source)).toEqual(expected);
    resetStudioSweepMemoryForTests();
    const field = estimateStudioSweepField(source);
    expect(measureSourceObjectEnvelope(source, field)).toEqual(expected);
    expect(measureWorkingSweepAndEnvelope({ ...source, data: source.data })).toEqual({ sweep: field, sourceEnvelope: expected });
  });

  it('uses the passed field (null included) and never measures it again', () => {
    let withField = 0, withNull = 0, envelopes = 0;
    for (const [, make] of CELLS) {
      const source = make();
      if (source.width < 160 || source.height < 160) continue;
      const field = estimateStudioSweepField(source);
      const envelope = count(() => measureSourceObjectEnvelope(source, field));
      expect(calls.field).toBe(0);
      expect(calls.cutoutSweepArgs).toHaveLength(1);
      expect(calls.cutoutSweepArgs[0]).toBe(field);
      if (field) withField += 1; else withNull += 1;
      if (envelope) envelopes += 1;
    }
    expect(withField).toBeGreaterThanOrEqual(5);
    expect(withNull).toBeGreaterThanOrEqual(2);
    expect(envelopes).toBeGreaterThanOrEqual(3);
  });

  it("Prepare's analyze step measures the field once and runs one sweep cutout per photo, on that field", () => {
    let reached = 0;
    for (const [, make] of CELLS) {
      const source = make();
      if (source.width < 160 || source.height < 160) continue;
      const { sweep } = count(() => measureWorkingSweepAndEnvelope(source));
      expect(calls.field).toBe(1);
      expect(calls.cutoutSweepArgs).toHaveLength(1);
      expect(calls.cutoutSweepArgs[0]).toBe(calls.fieldReturned[0]);
      expect(sweep).toBe(calls.fieldReturned[0]);
      reached += 1;
    }
    expect(reached).toBe(9);
    // The analyze path (browser-only, not runnable here) gets its field and envelope from the helper above.
    const runtime = readFileSync(fileURLToPath(new URL('./editorRuntime.ts', import.meta.url)), 'utf8');
    const analyze = runtime.slice(runtime.indexOf('async function computeWorkingAnalysisForDocument('), runtime.indexOf('export async function warmCatalogueEditor('));
    expect(analyze).toContain('const { sweep, sourceEnvelope } = measureWorkingSweepAndEnvelope({ width: workingW, height: workingH, data: workingRgba });');
    expect(analyze).not.toMatch(/estimateStudioSweepField\(|measureSourceObjectEnvelope\(/);
  });
});
