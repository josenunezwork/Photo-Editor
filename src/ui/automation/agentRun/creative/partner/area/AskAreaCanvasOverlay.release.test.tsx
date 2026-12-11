import { describe, expect, it } from 'vitest';
import { markEdgeDistance, markEdgeSeeds, resampleAreaMaskNearest } from '@/lib/selection/areaMaskFeather';
import { createSelectionFromMask, rasterizePolygon, rasterizeRectangle, type Selection } from '@/model/Selection';
import {
  askMarkPixelPassCount,
  hardSelectionWash,
  hardWashGeometry,
  markRows,
  paintAskMark,
  paintAskMarkPixels,
  type AskMarkLayer,
  type MarkGeometry,
} from './AskAreaCanvasOverlay';

// A copy of the two-pass paint this file replaced (one walk per layer, written byte by byte): the reference every
// new frame must equal.
function legacyPaint(geometry: MarkGeometry, layer: AskMarkLayer, line: number, dashCell: number): Uint8ClampedArray {
  const { washW, weights, dist } = geometry;
  const pixels = new Uint8ClampedArray(weights.length * 4);
  for (let i = 0; i < weights.length; i += 1) {
    const w = weights[i]!;
    const isIn = w > 0.5;
    const d = dist[i]!;
    let r: number;
    let g: number;
    let b: number;
    let alpha = 0;
    const cover = layer.contour ? Math.min(1, Math.max(0, line + 0.5 - d)) : 0;
    const gap = layer.dashed === true && cover > 0
      && ((Math.floor((i % washW) / dashCell) + Math.floor(Math.floor(i / washW) / dashCell)) & 1) === 1;
    if (cover > 0 && !gap) {
      if (isIn) { r = 255; g = 255; b = 255; alpha = Math.round(240 * cover); }
      else { r = 18; g = 18; b = 24; alpha = Math.round(215 * cover); }
    } else if (!layer.fill) {
      continue;
    } else {
      const lift = w * 12;
      const dim = (1 - w) * 64;
      if (lift >= dim) { r = 255; g = 255; b = 255; alpha = Math.round(lift); }
      else { r = 0; g = 0; b = 0; alpha = Math.round(dim); }
      if (alpha <= 0) continue;
    }
    const idx = i * 4;
    pixels[idx] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = alpha;
  }
  return pixels;
}

const W = 160;
const H = 120;

function rect(x0: number, y0: number, x1: number, y1: number, w = W, h = H): Float32Array {
  const m = new Float32Array(w * h);
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y += 1) for (let x = Math.max(0, x0); x < Math.min(w, x1); x += 1) m[y * w + x] = 1;
  return m;
}

function blob(): Float32Array {
  const m = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const a = Math.atan2(y - 60, x - 80);
      const r = 30 + 10 * Math.sin(a * 5);
      if (Math.hypot(x - 80, y - 60) < r) m[y * W + x] = 1;
    }
  }
  return m;
}

function feathered(): Float32Array {
  const m = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) m[y * W + x] = Math.max(0, Math.min(1, 1 - Math.hypot(x - 70, y - 50) / 40));
  }
  return m;
}

const MASKS: Record<string, () => Float32Array> = {
  rectangle: () => rect(40, 30, 110, 80),
  lasso: blob,
  feathered,
  'touching top and left': () => rect(0, 0, 60, 40),
  'touching bottom and right': () => rect(100, 70, W, H),
  'whole width band': () => rect(0, 50, W, 60),
  'single row': () => rect(30, 0, 90, 1),
  empty: () => new Float32Array(W * H),
};

const RELEASE_LAYERS: readonly AskMarkLayer[] = [{ fill: true, contour: false }, { fill: false, contour: true }];
const OTHER_LAYERS: readonly (readonly AskMarkLayer[])[] = [
  [{ fill: false, contour: false }, { fill: false, contour: true }],
  [{ fill: false, contour: true, dashed: true }],
  [{ fill: true, contour: true }],
];

function geometryOf(weights: Float32Array, kind: 'release' | 'final', rows: 'measured' | 'none' | 'stale' = 'measured'): MarkGeometry {
  const dist = kind === 'release' ? markEdgeSeeds(weights, W, H) : markEdgeDistance(weights, W, H);
  const base = { washW: W, washH: H, weights, dist };
  if (rows === 'none') return base;
  // Stale: bounds measured from another mark (a band near the top) that this geometry's weights do not match.
  if (rows === 'stale') return { ...base, rows: markRows(rect(0, 0, W, 4), W, H) };
  return { ...base, rows: markRows(weights, W, H) };
}

function paintNew(geometry: MarkGeometry, layers: readonly AskMarkLayer[], line: number, dashCell: number, targets?: Uint32Array[]): Uint8ClampedArray[] {
  const words = targets ?? layers.map(() => new Uint32Array(W * H));
  paintAskMarkPixels(words, layers, geometry, line, dashCell);
  return words.map((t) => new Uint8ClampedArray(t.buffer, t.byteOffset, t.length * 4));
}

function expectSame(actual: Uint8ClampedArray, expected: Uint8ClampedArray): void {
  let differing = 0;
  for (let i = 0; i < expected.length; i += 1) if (actual[i] !== expected[i]) differing += 1;
  expect(differing).toBe(0);
}

describe('Ask mark paint, one walk for wash and edge', () => {
  for (const [name, make] of Object.entries(MASKS)) {
    for (const kind of ['release', 'final'] as const) {
      it(`paints the ${kind} frame of a ${name} mark exactly as the two-pass paint did`, () => {
        const weights = make();
        const geometry = geometryOf(weights, kind);
        for (const [line, dashCell] of [[1.75, 5], [0.75, 2], [9.3, 12]] as const) {
          const out = paintNew(geometry, RELEASE_LAYERS, line, dashCell);
          RELEASE_LAYERS.forEach((layer, k) => expectSame(out[k]!, legacyPaint(geometry, layer, line, dashCell)));
          for (const layers of OTHER_LAYERS) {
            const other = paintNew(geometry, layers, line, dashCell);
            layers.forEach((layer, k) => expectSame(other[k]!, legacyPaint(geometry, layer, line, dashCell)));
          }
        }
      });
    }
  }

  it('walks the pixels once for both layers of a mark', () => {
    const geometry = geometryOf(rect(40, 30, 110, 80), 'release');
    const before = askMarkPixelPassCount();
    paintNew(geometry, RELEASE_LAYERS, 1.75, 5);
    expect(askMarkPixelPassCount() - before).toBe(1);
  });

  it('reads every row when the row bounds are missing or belong to other weights', () => {
    const weights = rect(40, 60, 110, 100);
    for (const rows of ['none', 'stale'] as const) {
      const geometry = geometryOf(weights, 'final', rows);
      const out = paintNew(geometry, RELEASE_LAYERS, 1.75, 5);
      RELEASE_LAYERS.forEach((layer, k) => expectSame(out[k]!, legacyPaint(geometry, layer, 1.75, 5)));
    }
  });

  it('leaves nothing of a larger mark behind when the same buffers paint a smaller one', () => {
    const targets = RELEASE_LAYERS.map(() => new Uint32Array(W * H));
    paintNew(geometryOf(rect(5, 5, 150, 115), 'final'), RELEASE_LAYERS, 1.75, 5, targets);
    const second = geometryOf(rect(70, 50, 90, 70), 'release');
    const out = paintNew(second, RELEASE_LAYERS, 1.75, 5, targets);
    RELEASE_LAYERS.forEach((layer, k) => expectSame(out[k]!, legacyPaint(second, layer, 1.75, 5)));
  });
});

/** A canvas stand-in that keeps what was put on it. */
function fakeCanvas() {
  const puts: ImageData[] = [];
  let created = 0;
  const context = {
    createImageData: (width: number, height: number) => {
      created += 1;
      return { width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' } as ImageData;
    },
    putImageData: (image: ImageData) => { puts.push(image); },
  };
  const element = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
  return { element, puts, created: () => created };
}

function selectionOf(mask: Float32Array, w: number, h: number): Selection {
  return createSelectionFromMask(w, h, mask);
}

describe('Ask selection release frame', () => {
  it('builds the release geometry exactly as the resample and edge seeds did, with true row bounds', () => {
    for (const [name, make] of Object.entries(MASKS)) {
      const small = make();
      for (const [outW, outH] of [[240, 180], [W, H], [97, 61]] as const) {
        const geometry = hardWashGeometry(small, W, H, outW, outH);
        const weights = resampleAreaMaskNearest(small, W, H, outW, outH);
        expect({ name, same: geometry.weights.every((v, i) => v === weights[i]) }).toEqual({ name, same: true });
        const seeds = markEdgeSeeds(weights, outW, outH);
        expect({ name, same: geometry.dist.every((v, i) => v === seeds[i]) }).toEqual({ name, same: true });
        const rows = markRows(weights, outW, outH);
        expect({ name, first: geometry.rows!.first, last: geometry.rows!.last }).toEqual({ name, first: rows.first, last: rows.last });
      }
    }
  });

  const DW = 3000;
  const DH = 2000;

  it('paints the hard wash and its 1 px outline as before, and reuses each canvas image for the next selection', () => {
    const fill = fakeCanvas();
    const contour = fakeCanvas();
    const paintOnce = (selection: Selection) => {
      const wash = hardSelectionWash(selection, DW, DH);
      paintAskMark([
        { element: fill.element, layer: RELEASE_LAYERS[0]! },
        { element: contour.element, layer: RELEASE_LAYERS[1]! },
      ], wash, { documentWidth: DW, documentHeight: DH, zoom: 0.3 });
      // The reference: the same two resamples, the edge seeds, and the old paint per layer.
      const gw = fill.element.width;
      const gh = fill.element.height;
      const weights = resampleAreaMaskNearest(wash.data, wash.width, wash.height, gw, gh);
      const geometry = { washW: gw, washH: gh, weights, dist: markEdgeSeeds(weights, gw, gh) };
      const scale = Math.max(gw / DW, gh / DH);
      const washPerScreenPx = scale / 0.3;
      const line = Math.max(0.75, 1.75 * washPerScreenPx);
      const dashCell = Math.max(2, Math.round(5 * washPerScreenPx));
      expectSame(fill.puts.at(-1)!.data, legacyPaint(geometry, RELEASE_LAYERS[0]!, line, dashCell));
      expectSame(contour.puts.at(-1)!.data, legacyPaint(geometry, RELEASE_LAYERS[1]!, line, dashCell));
    };
    paintOnce(rasterizeRectangle({ x: 200, y: 150, w: 2600, h: 1700 }, { width: DW, height: DH }));
    paintOnce(rasterizePolygon([{ x: 1400, y: 900 }, { x: 1700, y: 950 }, { x: 1600, y: 1200 }, { x: 1350, y: 1100 }], { width: DW, height: DH }));
    paintOnce(selectionOf(rect(0, 0, DW, 40, DW, DH), DW, DH));
    expect(fill.created()).toBe(1);
    expect(contour.created()).toBe(1);
  });
});

// Profile of the release frame (ASK_RELEASE_PROFILE=1): selection commit vs the hard wash vs its paint, at 12 and 24 MP.
describe.skipIf(!process.env.ASK_RELEASE_PROFILE)('Ask release profile', () => {
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const time = (fn: () => void) => { const t = performance.now(); fn(); return performance.now() - t; };
  for (const [label, dw, dh] of [['12 MP', 4000, 3000], ['24 MP', 6000, 4000]] as const) {
    for (const shape of ['marquee', 'lasso'] as const) {
      it(`${label} ${shape}`, () => {
        const rows: Record<string, number[]> = { commit: [], hardWashOld: [], hardWash: [], paintOld: [], paintNew: [] };
        const poly = Array.from({ length: 200 }, (_, i) => {
          const a = (i / 200) * Math.PI * 2;
          const r = 0.3 + 0.05 * Math.sin(a * 7);
          return { x: dw * (0.5 + r * Math.cos(a)), y: dh * (0.5 + r * Math.sin(a)) };
        });
        for (let run = 0; run < 4; run += 1) {
          const sw = Math.max(1, Math.round(dw * Math.min(1, 1024 / Math.max(dw, dh))));
          const sh = Math.max(1, Math.round(dh * Math.min(1, 1024 / Math.max(dw, dh))));
          let selection = null as Selection | null;
          rows.commit!.push(time(() => {
            selection = shape === 'marquee'
              ? rasterizeRectangle({ x: dw * 0.2, y: dh * 0.25, w: dw * 0.5, h: dh * 0.4 }, { width: dw, height: dh })
              : rasterizePolygon(poly, { width: dw, height: dh });
          }));
          rows.hardWashOld!.push(time(() => {
            const small = resampleAreaMaskNearest(selection!.data, dw, dh, sw, sh);
            const s2 = Math.min(1, 1536 / Math.max(dw, dh));
            const gw = Math.round(dw * s2);
            const gh = Math.round(dh * s2);
            const weights = resampleAreaMaskNearest(small, sw, sh, gw, gh);
            markEdgeSeeds(weights, gw, gh);
          }));
          let wash = null as ReturnType<typeof hardSelectionWash> | null;
          rows.hardWash!.push(time(() => { wash = hardSelectionWash(selection!, dw, dh); }));
          const fill = fakeCanvas();
          const contour = fakeCanvas();
          rows.paintNew!.push(time(() => paintAskMark([
            { element: fill.element, layer: RELEASE_LAYERS[0]! },
            { element: contour.element, layer: RELEASE_LAYERS[1]! },
          ], wash!, { documentWidth: dw, documentHeight: dh, zoom: 0.15 })));
          const gw = fill.element.width;
          const gh = fill.element.height;
          const weights = resampleAreaMaskNearest(wash!.data, wash!.width, wash!.height, gw, gh);
          const geometry = { washW: gw, washH: gh, weights, dist: markEdgeSeeds(weights, gw, gh) };
          rows.paintOld!.push(time(() => {
            for (const layer of RELEASE_LAYERS) legacyPaint(geometry, layer, 1.75, 5);
          }));
        }
        // Drop the first (cold) run; median of the other three.
        const summary = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, Number(median(v.slice(1)).toFixed(1))]));
        console.log(`[ask-release-profile] ${label} ${shape} ${JSON.stringify(summary)}`);
      });
    }
  }
});
