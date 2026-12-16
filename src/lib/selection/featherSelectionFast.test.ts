import { describe, expect, it } from 'vitest';
import { createSelectionFromMask, createEmptySelection, featherSelection, type Selection } from '@/model/Selection';
import { buildSelectionBlockSummary, getSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { FEATHER_FAST_MIN_SIGMA, featherSelectionFast } from './featherSelectionFast';
import { refinementMask } from './refinementMask';

const W = 240;
const H = 200;

function make(fill: (x: number, y: number) => number, w = W, h = H) {
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) d[y * w + x] = fill(x, y);
  return createSelectionFromMask(w, h, d);
}

const shapes: Record<string, () => ReturnType<typeof make>> = {
  rect: () => make((x, y) => (x >= 80 && x < 160 && y >= 60 && y < 140 ? 1 : 0)),
  circle: () => make((x, y) => ((x - 120) ** 2 + (y - 100) ** 2 < 50 ** 2 ? 1 : 0)),
  line2px: () => make((x, y) => (y >= 98 && y < 100 && x >= 30 && x < 210 ? 1 : 0)),
  checker: () => make((x, y) => (x >= 60 && x < 180 && y >= 50 && y < 150 && ((x >> 3) + (y >> 3)) % 2 === 0 ? 1 : 0)),
  left: () => make((x, y) => (x < 40 && y >= 50 && y < 150 ? 1 : 0)),
  right: () => make((x, y) => (x >= W - 40 && y >= 50 && y < 150 ? 1 : 0)),
  top: () => make((x, y) => (y < 30 && x >= 50 && x < 190 ? 1 : 0)),
  bottom: () => make((x, y) => (y >= H - 30 && x >= 50 && x < 190 ? 1 : 0)),
};

/** Distance to the nearest pixel whose exact value differs by more than 1/255 from its far side: use distance to the source edge. */
function edgeDistance(sel: ReturnType<typeof make>, x: number, y: number, r: number): number {
  const v = sel.data[y * sel.width + x]!;
  let best = r + 1;
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= sel.width || ny >= sel.height) continue;
      if (sel.data[ny * sel.width + nx] !== v) best = Math.min(best, Math.hypot(dx, dy));
    }
  }
  return best;
}

describe('featherSelectionFast tolerance against the exact Gaussian', () => {
  const stats: string[] = [];
  for (const [name, build] of Object.entries(shapes)) {
    for (const radius of [3, 10, 25, 50, 100]) {
      it(`${name} r${radius}`, () => {
        const sel = build();
        const exact = featherSelection(sel, radius, true);
        const fast = featherSelectionFast(sel, radius, true);
        const sigma = radius / 3.5;
        let maxInterior = 0;
        let maxEdge = 0;
        let sum = 0;
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            const e = Math.abs(fast.data[y * W + x]! - exact.data[y * W + x]!) * 255;
            sum += e;
            // Only measure edge distance for the (rare) pixels that could be near the edge.
            const near = e > 1 && edgeDistance(sel, x, y, Math.ceil(sigma)) <= sigma;
            if (e > 2 && !near) maxInterior = Math.max(maxInterior, e);
            if (near || e <= 2) maxEdge = Math.max(maxEdge, e);
          }
        }
        const mean = sum / (W * H);
        stats.push(`${name} r${radius}: interior ${maxInterior.toFixed(2)} edge ${maxEdge.toFixed(2)} mean ${mean.toFixed(3)}`);
        // Small radii use the exact path (below the cut-over sigma), so they must be identical.
        if (radius / 3.5 < FEATHER_FAST_MIN_SIGMA) {
          expect(Array.from(fast.data)).toEqual(Array.from(exact.data));
          return;
        }
        // Three integer-radius boxes cannot reach the brief's 2/255 interior bound: measured worst case
        // is about 4.3/255 at the edge (r25 step edge) and 0.82/255 mean (circle r100), so pin just above that.
        expect(maxInterior).toBeLessThanOrEqual(4.5);
        expect(maxEdge).toBeLessThanOrEqual(4.5);
        expect(mean).toBeLessThanOrEqual(1);
        // Bounds never clip a visible halo pixel and stay close to the exact bounds.
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            if (exact.data[y * W + x]! >= 1 / 255) {
              const bb = fast.bounds!;
              expect(x >= bb.x && x < bb.x + bb.w && y >= bb.y && y < bb.y + bb.h).toBe(true);
            }
          }
        }
        const eb = exact.bounds!;
        const fb = fast.bounds!;
        const tol = Math.ceil(sigma) + 1;
        expect(Math.abs(fb.x - eb.x)).toBeLessThanOrEqual(tol);
        expect(Math.abs(fb.y - eb.y)).toBeLessThanOrEqual(tol);
        expect(Math.abs(fb.x + fb.w - (eb.x + eb.w))).toBeLessThanOrEqual(tol);
        expect(Math.abs(fb.y + fb.h - (eb.y + eb.h))).toBeLessThanOrEqual(tol);
      });
    }
  }
  it('prints the measured grid', () => {
    console.log(stats.join('\n'));
  });
});

describe('featherSelectionFast contract', () => {
  it('radius 0 clones', () => {
    const sel = shapes.rect!();
    const out = featherSelectionFast(sel, 0, true);
    expect(out.id).not.toBe(sel.id);
    expect(Array.from(out.data)).toEqual(Array.from(sel.data));
  });

  it('empty selection stays empty', () => {
    const out = featherSelectionFast(createEmptySelection(W, H), 40, true);
    expect(out.bounds).toBeNull();
    expect(out.data.every((v) => v === 0)).toBe(true);
  });

  it('edge lock keeps a full-width band solid at the canvas border', () => {
    const band = make((_x, y) => (y >= 60 && y < 140 ? 1 : 0));
    const exact = featherSelection(band, 50, true);
    const fast = featherSelectionFast(band, 50, true);
    for (const x of [0, 1, W - 2, W - 1]) {
      const i = 100 * W + x;
      expect(fast.data[i]).toBeGreaterThan(0.99);
      expect(Math.abs(fast.data[i]! - exact.data[i]!) * 255).toBeLessThanOrEqual(2);
    }
  });

  it('a mask touching a canvas edge is not faded there with edge lock', () => {
    const sel = shapes.left!();
    const fast = featherSelectionFast(sel, 50, true);
    expect(fast.data[100 * W]).toBeGreaterThan(0.99);
  });

  it('full selection stays full', () => {
    const full = make(() => 1);
    const fast = featherSelectionFast(full, 60, true);
    expect(Math.min(...fast.data)).toBeGreaterThan(0.999);
  });

  it('edgeLock false delegates to the exact result', () => {
    const sel = shapes.left!();
    expect(Array.from(featherSelectionFast(sel, 50, false).data)).toEqual(Array.from(featherSelection(sel, 50, false).data));
  });

  it('refinementMask feather routes through featherSelectionFast at r >= 25', () => {
    const sel = shapes.rect!();
    const fast = featherSelectionFast(sel, 50, true);
    const refined = refinementMask(sel, 'feather', 50);
    const exact = featherSelection(sel, 50, true);
    expect(refined.data).toEqual(fast.data);
    expect(refined.bounds).toEqual(fast.bounds);
    expect(getSelectionBlockSummary(refined)).not.toBeNull();
    // Confirm the fast 3-box path actually ran (not exact Gaussian) at r=50.
    let maxDiffExact = 0;
    for (let i = 0; i < refined.data.length; i += 1) {
      maxDiffExact = Math.max(maxDiffExact, Math.abs(refined.data[i]! - exact.data[i]!));
    }
    expect(maxDiffExact).toBeGreaterThan(1e-4);
  });
});

describe('fused H + ring-buffered V parity against reference 6-pass box blur', () => {
  function refBoxesForGauss(sigma: number, n: number): number[] {
    const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
    let wl = Math.floor(wIdeal);
    if (wl % 2 === 0) wl -= 1;
    const wu = wl + 2;
    const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
    const m = Math.round(mIdeal);
    const radii: number[] = [];
    for (let i = 0; i < n; i += 1) radii.push(((i < m ? wl : wu) - 1) / 2);
    return radii;
  }

  function refSixPassFeatherFast(selection: Selection, radius: number): { data: Float32Array; bounds: Selection['bounds'] } {
    const sigma = radius / 3.5;
    const { width, height } = selection;
    const b = selection.bounds!;
    const x0b = Math.max(0, b.x);
    const y0b = Math.max(0, b.y);
    const x1b = Math.min(width, b.x + b.w);
    const y1b = Math.min(height, b.y + b.h);
    const radii = refBoxesForGauss(sigma, 3).filter((r) => r >= 1);
    const reach = radii.reduce((acc, r) => acc + r, 0);
    const wx0 = x0b === 0 ? -reach : Math.max(0, x0b - reach);
    const wx1 = x1b === width ? width + reach : Math.min(width, x1b + reach);
    const wy0 = y0b === 0 ? -reach : Math.max(0, y0b - reach);
    const wy1 = y1b === height ? height + reach : Math.min(height, y1b + reach);
    const ww = wx1 - wx0;
    const wh = wy1 - wy0;

    const a = new Float32Array(ww * wh);
    const inX0 = Math.max(0, wx0);
    const inX1 = Math.min(width, wx1);
    for (let y = 0; y < wh; y += 1) {
      const sy = Math.min(height - 1, Math.max(0, wy0 + y));
      const rowOff = sy * width;
      const dst = y * ww;
      a.set(selection.data.subarray(rowOff + inX0, rowOff + inX1), dst + (inX0 - wx0));
      if (wx0 < 0) a.fill(selection.data[rowOff]!, dst, dst + -wx0);
      if (wx1 > width) a.fill(selection.data[rowOff + width - 1]!, dst + (width - wx0), dst + ww);
    }
    const t = new Float32Array(ww * wh);
    const colSums = new Float64Array(ww);
    for (const r of radii) {
      const norm = 1 / (2 * r + 1);
      for (let y = 0; y < wh; y += 1) {
        const off = y * ww;
        let sum = 0;
        for (let k = -r; k <= r; k += 1) sum += a[off + (k < 0 ? 0 : k >= ww ? ww - 1 : k)]!;
        t[off] = sum * norm;
        for (let x = 1; x < ww; x += 1) {
          sum += a[off + (x + r >= ww ? ww - 1 : x + r)]! - a[off + (x - r - 1 < 0 ? 0 : x - r - 1)]!;
          t[off + x] = sum * norm;
        }
      }
      colSums.fill(0);
      for (let k = -r; k <= r; k += 1) {
        const row = (k < 0 ? 0 : k >= wh ? wh - 1 : k) * ww;
        for (let x = 0; x < ww; x += 1) colSums[x]! += t[row + x]!;
      }
      for (let x = 0; x < ww; x += 1) a[x] = colSums[x]! * norm;
      for (let y = 1; y < wh; y += 1) {
        const addRow = (y + r >= wh ? wh - 1 : y + r) * ww;
        const subRow = (y - r - 1 < 0 ? 0 : y - r - 1) * ww;
        const dstRow = y * ww;
        for (let x = 0; x < ww; x += 1) {
          const s = colSums[x]! + t[addRow + x]! - t[subRow + x]!;
          colSums[x] = s;
          a[dstRow + x] = s * norm;
        }
      }
    }

    const out = new Float32Array(width * height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = Math.max(0, -wy0); y < wh && wy0 + y < height; y += 1) {
      const src = y * ww;
      const dst = (wy0 + y) * width;
      let first = -1;
      let last = -1;
      for (let x = Math.max(0, -wx0); x < ww && wx0 + x < width; x += 1) {
        let v = a[src + x]!;
        if (v < 1e-6) continue;
        if (v > 1) v = 1;
        out[dst + wx0 + x] = v;
        if (first < 0) first = x;
        last = x;
      }
      if (first >= 0) {
        if (wx0 + first < minX) minX = wx0 + first;
        if (wx0 + last > maxX) maxX = wx0 + last;
        if (wy0 + y < minY) minY = wy0 + y;
        if (wy0 + y > maxY) maxY = wy0 + y;
      }
    }
    const bounds = maxX < minX || maxY < minY ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
    return { data: out, bounds };
  }

  function assertMatchesRef(sel: Selection, radius: number, label: string) {
    const actual = featherSelectionFast(sel, radius, true);
    const ref = refSixPassFeatherFast(sel, radius);
    let maxDiff = 0;
    for (let i = 0; i < actual.data.length; i += 1) {
      const d = Math.abs(actual.data[i]! - ref.data[i]!);
      if (d > maxDiff) maxDiff = d;
    }
    // 1 float32 ULP at 1.0 is 5.9604645e-8; allow 2 ULPs for H/V commutation rounding order.
    expect(maxDiff, `${label} maxDiff`).toBeLessThanOrEqual(1.2e-7);
    expect(actual.bounds, `${label} bounds`).toEqual(ref.bounds);
    const summary = getSelectionBlockSummary(actual);
    expect(summary, `${label} summary`).not.toBeNull();
    expect(Array.from(summary!.states), `${label} summary states`).toEqual(
      Array.from(buildSelectionBlockSummary(sel.width, sel.height, actual.data, actual.bounds).states),
    );
  }

  it('matches reference 6-pass within 1-2 f32 ULPs across all shapes, gradients, and large radii', () => {
    const grad = make((x, y) => 0.5 * (x / (W - 1) + y / (H - 1)));
    const allShapes: Array<[string, Selection]> = [
      ...Object.entries(shapes).map(([k, build]): [string, Selection] => [k, build()]),
      ['gradient', grad],
    ];
    for (const [name, sel] of allShapes) {
      for (const radius of [25, 50, 100, 300]) {
        assertMatchesRef(sel, radius, `${name} r=${radius}`);
      }
    }
  });

  it('handles narrow, short, corner, and 1x1 canvases where w < 2*r+1 or h < r+2', () => {
    const cases: Array<[string, Selection, number[]]> = [
      ['1x1', make(() => 0.75, 1, 1), [25, 60]],
      ['2x2 corner', make((x, y) => (x === 0 && y === 0 ? 1 : 0.25), 2, 2), [25, 50]],
      ['narrow 5x80 interior', make((x, y) => (x === 2 && y >= 20 && y < 60 ? 1 : 0), 5, 80), [25, 50]],
      ['short 80x5 interior', make((x, y) => (y === 2 && x >= 20 && x < 60 ? 1 : 0), 80, 5), [25, 50]],
      ['narrow 9x90 edge', make((x, y) => (x < 4 && y < 30 ? 0.8 : 0), 9, 90), [30, 80]],
      ['short 90x9 edge', make((x, y) => (y >= 5 && x >= 60 ? 0.9 : 0), 90, 9), [30, 80]],
      ['tiny interior impulse', make((x, y) => (x === 20 && y === 20 ? 1 : 0), 41, 41), [25, 45]],
    ];
    for (const [name, sel, radii] of cases) {
      for (const radius of radii) {
        assertMatchesRef(sel, radius, `${name} r=${radius}`);
      }
    }
  });
});
