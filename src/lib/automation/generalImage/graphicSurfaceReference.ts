/**
 * Surface-aware reference for the paid "add a graphic" fidelity gate.
 *
 * The on-device placement is flat. A paid model prints onto the surface it sees, so on a jar or a turned
 * panel a correct print bends: its baseline slants or bows, and its ends foreshorten. The fidelity gate
 * (`measureGraphicFidelity`) compares against the flat placement up to a similarity, so it rejects those.
 *
 * This step fits the bend the paid print shows, using only shape terms a rigid print on a developable
 * surface can produce, and re-draws the local placement through that bend. The gate then judges ink identity
 * (letters, colours, proportions) against the bent reference with its own unchanged limits.
 *
 *   x' = x − edge·hw·u³                      (ends of a wrap foreshorten; the centre keeps its scale)
 *   y' = y·(1 + keystone·u) + shear·x + bow·hw·u²   (u = x / hw, hw = half the ink width)
 *
 * What the bend may NOT contain: a uniform scale on one axis (a stretch), a horizontal shear (slanted
 * letterforms), or any free-form term. Size and position stay with the gate's similarity bounds. A bend
 * parameter on its bound means the print left the family, and the route rejects it.
 *
 * Limit, stated plainly: nothing here knows the true surface. A slanted print on a flat face fits the
 * family too; the route bounds that by sending a tight mask and by judging only what lies inside it.
 *
 * Pure: no I/O.
 */
import { dilate } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { alphaBounds, downsamplePlane, downsampleRgb, luma, sobel } from './graphicFidelity';

export interface GraphicSurfaceWarp {
  /** Baseline slope: y gained per x. */
  readonly shear: number;
  /** Baseline bow at the ink's ends, as a share of half the ink width. */
  readonly bow: number;
  /** Foreshortening at the ink's ends, as a share of half the ink width (a wrap of half-angle ≈ √(6·edge)). */
  readonly edge: number;
  /** Height change per half ink width (perspective across a turned face). */
  readonly keystone: number;
}

export interface GraphicSurfaceReference {
  readonly kind: 'flat' | 'bent';
  /** The reference to judge against: the inputs themselves when flat, the re-drawn placement when bent. */
  readonly localProjection: RgbaImage;
  readonly inkAlpha: Uint8Array;
  readonly warp: GraphicSurfaceWarp;
  readonly atBound: readonly (keyof GraphicSurfaceWarp)[];
  readonly flatCorrelation: number;
  readonly bentCorrelation: number;
}

export const GRAPHIC_SURFACE_LIMITS = Object.freeze({
  shear: 0.2,
  bow: 0.15,
  /**
   * A baseline bows because the surface wraps, and a wrap also foreshortens the ends. A bow above `freeBow` must
   * come with end foreshortening of at least `bowNeedsEdge` times its size. On the graded replies every right print
   * bowed 0.04 or less; the two wavy ones bowed 0.065 and 0.09 with almost no foreshortening.
   */
  freeBow: 0.03,
  bowNeedsEdge: 1 / 3,
  /** A wrap of about 44° half-angle. */
  edge: 0.1,
  /**
   * Ends up to 12% taller or shorter. Was 0.08: small marks whose icon end came back a little taller than its
   * wordmark sat exactly on that bound and looked right. At 0.16 a ring 13 to 20% taller than supplied would pass.
   */
  keystone: 0.12,
  /** The bend must explain the paid print this much better than a plain shift and scale before it is used. */
  minGain: 0.03,
  /** Shift and scale searched while fitting; the gate applies its own bounds afterwards. */
  translation: 0.03,
  minScale: 0.88,
  maxScale: 1.15,
});

const FLAT: GraphicSurfaceWarp = Object.freeze({ shear: 0, bow: 0, edge: 0, keystone: 0 });
const WORK_LONG_SIDE = 1024;
const MAX_POINTS = 2500;

export interface GraphicSurfaceReferenceInput {
  readonly before: RgbaImage;
  readonly paid: RgbaImage;
  readonly localProjection: RgbaImage;
  readonly inkAlpha: Uint8Array;
}

/** [tx, ty, scale, shear, bow, edge, keystone] */
type Params = [number, number, number, number, number, number, number];

export function fitGraphicSurfaceReference(input: GraphicSurfaceReferenceInput): GraphicSurfaceReference {
  const { before, paid, localProjection, inkAlpha } = input;
  const { width: W, height: H } = before;
  const flat = (flatCorrelation = 0, bentCorrelation = 0, atBound: (keyof GraphicSurfaceWarp)[] = []): GraphicSurfaceReference =>
    ({ kind: 'flat', localProjection, inkAlpha, warp: FLAT, atBound, flatCorrelation, bentCorrelation });
  if (paid.width !== W || paid.height !== H || localProjection.width !== W || localProjection.height !== H || inkAlpha.length !== W * H) return flat();
  const box = alphaBounds(inkAlpha, W, H);
  if (!box || box.width < 8 || box.height < 4) return flat();

  const longSide = Math.max(W, H);
  const s = Math.min(1, WORK_LONG_SIDE / longSide);
  const L = GRAPHIC_SURFACE_LIMITS;
  const tB = L.translation * longSide * s;
  const pad = Math.ceil(L.translation * longSide + 0.4 * Math.max(box.width, box.height) + 8);
  const window = {
    x0: Math.max(0, box.x - pad), y0: Math.max(0, box.y - pad),
    x1: Math.min(W, box.x + box.width + pad), y1: Math.min(H, box.y + box.height + pad),
  };
  const w = Math.max(3, Math.round((window.x1 - window.x0) * s)), h = Math.max(3, Math.round((window.y1 - window.y0) * s));
  const n = w * h;
  const A = downsamplePlane(inkAlpha, W, window, w, h);
  const [lgx, lgy] = sobel(luma(downsampleRgb(localProjection, window, w, h), n), w, h);
  const [pgx, pgy] = sobel(luma(downsampleRgb(paid, window, w, h), n), w, h);

  const coverage = new Uint8Array(n);
  let cx = 0, cy = 0, aSum = 0;
  for (let i = 0; i < n; i++) {
    if (A[i]! <= 0) continue;
    coverage[i] = 1;
    cx += (i % w) * A[i]!; cy += Math.floor(i / w) * A[i]!; aSum += A[i]!;
  }
  if (aSum <= 0) return flat();
  cx /= aSum; cy /= aSum;
  const hw = Math.max(4, box.width * s / 2);
  const footprint = dilate(coverage, w, h, 1);
  const index: number[] = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (footprint[y * w + x]) index.push(y * w + x);
  if (index.length < 16) return flat();
  const stride = Math.max(1, Math.ceil(index.length / MAX_POINTS));
  const pts: number[] = [];
  for (let j = 0; j < index.length; j += stride) {
    const i = index[j]!;
    pts.push(i % w - cx, Math.floor(i / w) - cy, lgx[i]!, lgy[i]!);
  }

  const score = (p: Params): number => {
    const [tx, ty, scale, shear, bow, edge, keystone] = p;
    // Polarity-free, like the gate's own alignment (`measureGraphicFidelity`, step 1).
    let sab = 0, saa = 0, sbb = 0;
    for (let k = 0; k < pts.length; k += 4) {
      const dx = pts[k]!, dy = pts[k + 1]!, u = dx / hw;
      const qx = cx + tx + scale * (dx - edge * hw * u * u * u);
      const qy = cy + ty + scale * (dy * (1 + keystone * u) + shear * dx + bow * hw * u * u);
      let bx = 0, by = 0;
      if (qx >= 0 && qy >= 0 && qx <= w - 1 && qy <= h - 1) {
        const x0 = Math.min(w - 2, Math.floor(qx)), y0 = Math.min(h - 2, Math.floor(qy));
        const fx = qx - x0, fy = qy - y0, i = y0 * w + x0;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        bx = pgx[i]! * w00 + pgx[i + 1]! * w10 + pgx[i + w]! * w01 + pgx[i + w + 1]! * w11;
        by = pgy[i]! * w00 + pgy[i + 1]! * w10 + pgy[i + w]! * w01 + pgy[i + w + 1]! * w11;
      }
      const ax = pts[k + 2]!, ay = pts[k + 3]!;
      sab += Math.abs(ax * bx + ay * by); saa += ax * ax + ay * ay; sbb += bx * bx + by * by;
    }
    return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
  };

  const lo: Params = [-tB, -tB, L.minScale, -L.shear, -L.bow, 0, -L.keystone];
  const hi: Params = [tB, tB, L.maxScale, L.shear, L.bow, L.edge, L.keystone];
  const steps: Params = [2, 2, 0.02, 0.03, 0.02, 0.02, 0.03];
  /** Coordinate pattern search over the first `dims` parameters. */
  const refine = (start: Params, dims: number): { p: Params; v: number } => {
    let p = start, v = score(p);
    const step = [...steps] as Params;
    for (let round = 0; round < 60 && step[0] >= 0.2; round++) {
      let moved = false;
      for (let d = 0; d < dims; d++) for (const sign of [-1, 1]) {
        const q = [...p] as Params;
        q[d] = Math.max(lo[d]!, Math.min(hi[d]!, q[d]! + sign * step[d]!));
        const value = score(q);
        if (value > v + 1e-9) { v = value; p = q; moved = true; }
      }
      if (!moved) for (let d = 0; d < 7; d++) step[d] = step[d]! / 2;
    }
    return { p, v };
  };

  // Flat arm: shift and scale only, from a coarse grid.
  let flatBest = { p: [0, 0, 1, 0, 0, 0, 0] as Params, v: -Infinity };
  const grid = Math.max(1.5, Math.min(3, tB / 6));
  const coarse: { p: Params; v: number }[] = [];
  for (let ty = -tB; ty <= tB + 1e-9; ty += grid) for (let tx = -tB; tx <= tB + 1e-9; tx += grid) for (const scale of [0.92, 0.96, 1, 1.04, 1.08]) {
    const p: Params = [tx, ty, scale, 0, 0, 0, 0];
    coarse.push({ p, v: score(p) });
  }
  coarse.sort((a, b) => b.v - a.v);
  for (const seed of coarse.slice(0, 3)) {
    const r = refine(seed.p, 3);
    if (r.v > flatBest.v) flatBest = r;
  }

  // Bent arm: all seven, seeded from the flat fit and from a few bends (a bent print has no good flat seed).
  let bentBest = flatBest;
  for (const shear of [-0.1, 0, 0.1]) for (const bow of [-0.06, 0, 0.06]) for (const edge of [0, 0.05]) {
    if (!shear && !bow && !edge) continue;
    const [tx, ty, scale] = flatBest.p;
    const seeded = refine([tx, ty, scale, shear, bow, edge, 0], 3);
    const r = refine(seeded.p, 7);
    if (r.v > bentBest.v) bentBest = r;
  }
  const direct = refine(flatBest.p, 7);
  if (direct.v > bentBest.v) bentBest = direct;

  if (bentBest.v - flatBest.v < L.minGain) return flat(flatBest.v, bentBest.v);
  const [, , , shear, bow, edge, keystone] = bentBest.p;
  const warp: GraphicSurfaceWarp = { shear, bow, edge, keystone };
  const atBound: (keyof GraphicSurfaceWarp)[] = [];
  if (Math.abs(shear) >= L.shear - 1e-3) atBound.push('shear');
  if (Math.abs(bow) >= L.bow - 1e-3 || Math.abs(bow) > L.freeBow && edge < Math.abs(bow) * L.bowNeedsEdge) atBound.push('bow');
  if (edge >= L.edge - 1e-3) atBound.push('edge');
  if (Math.abs(keystone) >= L.keystone - 1e-3) atBound.push('keystone');
  if (atBound.length) return { ...flat(flatBest.v, bentBest.v, atBound), warp };

  const bent = bendReference(before, localProjection, inkAlpha, warp, window.x0 + cx / s, window.y0 + cy / s, box.width / 2);
  return { kind: 'bent', localProjection: bent.image, inkAlpha: bent.ink, warp, atBound, flatCorrelation: flatBest.v, bentCorrelation: bentBest.v };
}

/**
 * Re-draws the local placement through the bend about (cx, cy), in source pixels: every output pixel takes
 * the local ink difference (local minus clean plate) from where the bend maps it from, added to the clean plate.
 */
export function bendReference(
  before: RgbaImage, localProjection: RgbaImage, inkAlpha: Uint8Array, warp: GraphicSurfaceWarp, cx: number, cy: number, halfWidth: number,
): { image: RgbaImage; ink: Uint8Array } {
  const { width: W, height: H } = before;
  const data = new Uint8Array(before.data);
  const ink = new Uint8Array(W * H);
  const box = alphaBounds(inkAlpha, W, H);
  if (!box) return { image: { width: W, height: H, data }, ink };
  const reach = Math.ceil((Math.abs(warp.shear) + Math.abs(warp.bow) + Math.abs(warp.keystone)) * Math.max(box.width, box.height) + 4);
  const x0 = Math.max(0, box.x - reach), x1 = Math.min(W, box.x + box.width + reach);
  const y0 = Math.max(0, box.y - reach), y1 = Math.min(H, box.y + box.height + reach);
  const hw = Math.max(1, halfWidth);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    // Invert x' = dx − edge·hw·u³ by Newton steps, then y directly.
    const tx = x - cx;
    let dx = tx;
    for (let k = 0; k < 5; k++) {
      const u = dx / hw;
      dx -= (dx - warp.edge * hw * u * u * u - tx) / Math.max(0.2, 1 - 3 * warp.edge * u * u);
    }
    const u = dx / hw;
    const dy = (y - cy - warp.shear * dx - warp.bow * hw * u * u) / Math.max(0.2, 1 + warp.keystone * u);
    const sx = cx + dx, sy = cy + dy;
    if (sx < 0 || sy < 0 || sx > W - 1 || sy > H - 1) continue;
    const ix = Math.min(W - 2, Math.floor(sx)), iy = Math.min(H - 2, Math.floor(sy));
    const fx = sx - ix, fy = sy - iy, i = iy * W + ix;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    const alpha = inkAlpha[i]! * w00 + inkAlpha[i + 1]! * w10 + inkAlpha[i + W]! * w01 + inkAlpha[i + W + 1]! * w11;
    if (alpha <= 0) continue;
    const o = (y * W + x) * 4;
    ink[y * W + x] = Math.round(alpha);
    for (let c = 0; c < 3; c++) {
      const delta = (localProjection.data[i * 4 + c]! - before.data[i * 4 + c]!) * w00
        + (localProjection.data[(i + 1) * 4 + c]! - before.data[(i + 1) * 4 + c]!) * w10
        + (localProjection.data[(i + W) * 4 + c]! - before.data[(i + W) * 4 + c]!) * w01
        + (localProjection.data[(i + W + 1) * 4 + c]! - before.data[(i + W + 1) * 4 + c]!) * w11;
      data[o + c] = Math.max(0, Math.min(255, Math.round(before.data[o + c]! + delta)));
    }
  }
  return { image: { width: W, height: H, data }, ink };
}
