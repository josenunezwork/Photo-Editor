import { carriedOn, readFootShadow, type FootShadowReading } from './existingShadow';
import { feelFor, LEAST_SURE } from './feel';
import { cutOut, LINEAR, toByteFast } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { gauss } from './shadowRim';
import { coverInside, type HandRect } from './shape';
import { linearToEye, type HandPoint } from './snapPath';

/**
 * Strengthens a thing's existing shadow in place: keeps its exact shape, side and soft end, deepens it in linear light
 * without shifting floor color or grain, and adds a tight contact line right under the foot if that is missing.
 */

/** Default `stroke.amount` for `keep: 'shadow'` (leaves room up to `contract.ts`'s max 3.0 for 5 Stronger steps). */
export const DEFAULT_STRENGTHEN_AMOUNT = 1.5;

const LIKE = 0.06, UNLIKE = 0.16;
const SHARE_SCALE = 65535;
const DARK_SCALE = 8192;

/** Smooth 0..1 ramp between `edge0` and `edge1`. */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Smoothly extends a tight resting-foot contact crease shifted slightly toward the existing shadow's side. */
function contactCrease(foot: readonly HandPoint[], footWidth: number, w: number, h: number, sideDir: number): Float32Array {
  const a = foot[0]!, b = foot.at(-1)!;
  const sag = Math.max(footWidth * 0.06, ...foot.map((p) => p.y - (a.y + (b.y - a.y) * (p.x - a.x) / (b.x - a.x || 1))));
  const back = Array.from({ length: 16 }, (_, i) => {
    const t = 1 - (i + 0.5) / 16;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - sag * 0.45 * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)) };
  });
  const lee = sideDir * footWidth * 0.025;
  const poly = [...foot, ...back].map((p) => ({ x: p.x + lee, y: p.y + footWidth * 0.008, press: 1 }));
  const out = new Float32Array(w * h);
  const cover = coverInside(poly, 0, { width: w, height: h });
  if (cover) {
    for (let y = 0; y < cover.rect.h; y += 1) {
      out.set(cover.data.subarray(y * cover.rect.w, (y + 1) * cover.rect.w), (y + cover.rect.y) * w + cover.rect.x);
    }
  }
  const blurred = gauss(out, w, h, Math.max(0.7, footWidth * 0.014));
  return Float32Array.from(blurred, (v) => Math.min(1, Math.max(0, v * 2.2)) ** 1.4);
}

export async function strengthenShadow({ photo, stroke, scale }: HandTask, existing?: FootShadowReading): Promise<HandAnswer> {
  const felt = stroke.hold === 'none' ? { line: stroke.path, moved: 0, sure: 1 } : feelFor(photo, stroke, scale);
  let line = felt.sure >= LEAST_SURE ? felt.line : stroke.path;
  const nothing = (say: string): HandAnswer => ({ say, patch: null, path: line });
  let reading = existing ?? readFootShadow(photo, line);
  // If snapping nudged the foot slightly off a crisp side shadow, fall back to the unsnapped path before giving up.
  if (!existing && !reading.hasShadow && line !== stroke.path) {
    const fallback = readFootShadow(photo, stroke.path);
    if (fallback.hasShadow) { reading = fallback; line = stroke.path; }
  }
  const grid = reading.grid;
  if (!reading.hasShadow || !grid) return nothing('No existing shadow was found there to strengthen.');

  const { roi, w, h, kx, ky, foot, footAt, footLeft, footRight, footWidth, groundRgb, depthStops, thingMask, coveredMask, noiseStops } = grid;
  const n = w * h;

  // Carry the shadow depth across the full dilated exclusion zone (`coveredMask`) right up to `thingMask`, so the
  // 2-cell exclusion moat around the foot never creates an undarkened pale halo or detached dark crescent.
  const freeWeight = Float32Array.from(coveredMask, (on) => (on ? 0 : 1));
  const filledDepth = carriedOn(depthStops, freeWeight, w, h);
  const smoothDepth = gauss(filledDepth, w, h, Math.max(0.8, Math.min(1.6, footWidth * 0.02)));

  // Scale strength by `stroke.amount` (default 1.5 -> 1.0x boost; 0.4..3.0 -> 0.27x..2.0x).
  const amountScale = Math.max(0.25, Math.min(2.2, stroke.amount / DEFAULT_STRENGTHEN_AMOUNT));
  const peak = Math.max(0.08, reading.strength);
  const targetAdd = (0.55 + 0.28 * Math.min(1.2, peak)) * amountScale;
  const boost = Math.min(4.2, targetAdd / peak);
  const lowFloor = Math.max(0.012, noiseStops * 1.4);

  // Measure existing darkness right along the contact line under the foot (75th percentile so a wide foot endpoint
  // sticking past a curved base onto lit floor does not falsely trigger a contact crease on a deep shadow).
  const contactSamples: number[] = [];
  for (let x = Math.max(0, Math.floor(footLeft + footWidth * 0.1)); x <= Math.min(w - 1, Math.ceil(footRight - footWidth * 0.1)); x += 1) {
    const fy = footAt[x]!;
    if (fy < 0) continue;
    let best = 0;
    for (const dy of [1, 2, 3]) {
      const y = Math.min(h - 1, Math.round(fy + dy));
      best = Math.max(best, smoothDepth[y * w + x]!);
    }
    contactSamples.push(best);
  }
  contactSamples.sort((a, b) => a - b);
  const contactP75 = contactSamples.length ? contactSamples[Math.floor(contactSamples.length * 0.75)]! : peak;
  // A shadow whose peak is already deep (>= 0.75 st) is already grounded; only faint/floating shadows need a contact crease.
  const contactNow = peak >= 0.75 ? peak : Math.max(peak * 0.5, contactP75);
  const contactAfter = contactNow * (1 + boost);
  const needContact = peak >= 0.75 ? 0 : Math.max(0, Math.min(0.95 * amountScale, (0.95 - contactAfter) * amountScale));
  const sideDir = reading.lightFrom === 'left' ? 1 : reading.lightFrom === 'right' ? -1 : 0;
  const crease = needContact > 0.05 ? contactCrease(foot, footWidth, w, h, sideDir) : null;

  // Total added darkening in stops at each grid cell, with a soft knee so nothing clips to flat ink.
  const extraStops = new Float32Array(n);
  const maxExtra = 1.65 * amountScale;
  let minGx = w, maxGx = -1, minGy = h, maxGy = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const s = smoothDepth[i]!;
      const gate = smoothstep(lowFloor, lowFloor * 2.5, s);
      const body = s * boost * gate;
      // Keep any added contact crease tied to the foot where shade or object contact actually sits.
      const touch = crease ? crease[i]! * needContact * (0.25 + 0.75 * smoothstep(lowFloor * 0.5, lowFloor * 2.5, s)) : 0;
      const raw = body + touch;
      const val = raw > 0 ? maxExtra * (1 - Math.exp(-raw / maxExtra)) : 0;
      extraStops[i] = val;
      if (val > 0.004) {
        if (x < minGx) minGx = x; if (x > maxGx) maxGx = x;
        if (y < minGy) minGy = y; if (y > maxGy) maxGy = y;
      }
    }
  }
  if (maxGx < minGx || maxGy < minGy) return nothing('Could not strengthen the existing shadow there.');

  // Tighten the pixel work and patch rect to the active shadow bounds so 24 MP photos allocate only the shadow box.
  const padX = Math.ceil(kx * 2) + 4, padY = Math.ceil(ky * 2) + 4;
  const px0 = Math.max(roi.x, Math.floor(roi.x + minGx * kx) - padX);
  const py0 = Math.max(roi.y, Math.floor(roi.y + minGy * ky) - padY);
  const px1 = Math.min(roi.x + roi.w, Math.ceil(roi.x + (maxGx + 1) * kx) + padX);
  const py1 = Math.min(roi.y + roi.h, Math.ceil(roi.y + (maxGy + 1) * ky) + padY);
  const rect: HandRect = { x: px0, y: py0, w: px1 - px0, h: py1 - py0 };
  if (rect.w <= 0 || rect.h <= 0) return nothing('Could not strengthen the existing shadow there.');

  // Expected appearance of the shadowed ground at each grid cell (in perceptual eyeColor) so even a dark existing
  // shadow is recognized as ground right up to the thing's edge, leaving zero gray scrap and never touching the thing.
  const exp0 = new Float32Array(n), exp1 = new Float32Array(n), exp2 = new Float32Array(n);
  const unsh0 = new Float32Array(n), unsh1 = new Float32Array(n), unsh2 = new Float32Array(n);
  const tmpEye = new Float32Array(3);
  for (let i = 0; i < n; i += 1) {
    const gr = groundRgb[0][i]!, gg = groundRgb[1][i]!, gb = groundRgb[2][i]!;
    linearToEye(gr, gg, gb, tmpEye, 0);
    unsh0[i] = tmpEye[0]!; unsh1[i] = tmpEye[1]!; unsh2[i] = tmpEye[2]!;
    const atten = 2 ** (-smoothDepth[i]!);
    linearToEye(gr * atten, gg * atten, gb * atten, tmpEye, 0);
    exp0[i] = tmpEye[0]!; exp1[i] = tmpEye[1]!; exp2[i] = tmpEye[2]!;
  }
  const thingSmooth = gauss(Float32Array.from(thingMask), w, h, 0.9);

  const data = cutOut(photo, rect);
  const rw = rect.w, rh = rect.h;
  const offX = rect.x - roi.x, offY = rect.y - roi.y;
  const shares = new Uint16Array(rw * rh);
  const darks = new Uint16Array(rw * rh);
  const own = new Float32Array(3);
  const grainTol = Math.min(0.06, noiseStops * 1.2);
  const invSpan = 1 / (UNLIKE - LIKE);
  const invKx = 1 / kx, invKy = 1 / ky, rimPad = Math.max(1.5, ky);

  // Precompute x-axis grid indices, fractions, and interpolated foot rim once per column.
  const colX0 = new Int32Array(rw), colX1 = new Int32Array(rw);
  const colS = new Float32Array(rw), colRim = new Float32Array(rw);
  for (let x = 0; x < rw; x += 1) {
    const u = Math.max(0, (x + offX + 0.5) * invKx - 0.5);
    const x0 = Math.min(w - 1, u | 0), x1 = Math.min(w - 1, x0 + 1);
    colX0[x] = x0; colX1[x] = x1; colS[x] = Math.max(0, u - x0);
    const p = footAt[x0]!, q = footAt[x1]!;
    colRim[x] = p < 0 || q < 0 ? Math.max(p, q) : p + (q - p) * (u - x0);
  }

  for (let y = 0; y < rh; y += 1) {
    const roiY = y + offY;
    const v = Math.max(0, (roiY + 0.5) * invKy - 0.5);
    const y0 = Math.min(h - 1, v | 0), y1 = Math.min(h - 1, y0 + 1), t = Math.max(0, v - y0);
    const r0 = y0 * w, r1 = y1 * w, w1t = 1 - t;
    const row = y * rw;
    for (let x = 0; x < rw; x += 1) {
      const idx = row + x, at = idx * 4;
      if (!data[at + 3]) continue;
      const x0 = colX0[x]!, x1 = colX1[x]!, s = colS[x]!;
      const i00 = r0 + x0, i01 = r0 + x1, i10 = r1 + x0, i11 = r1 + x1;
      const w00 = (1 - s) * w1t, w01 = s * w1t, w10 = (1 - s) * t, w11 = s * t;
      const dark = extraStops[i00]! * w00 + extraStops[i01]! * w01 + extraStops[i10]! * w10 + extraStops[i11]! * w11;
      if (dark <= 0.004) continue;
      const rim = colRim[x]!;
      const below = rim < 0 ? 1 : Math.min(1, Math.max(0, roiY + 1 - rim * ky + rimPad));
      const notThing = 1 - smoothstep(0.45, 0.82, thingSmooth[i00]! * w00 + thingSmooth[i01]! * w01 + thingSmooth[i10]! * w10 + thingSmooth[i11]! * w11);
      const localDepth = smoothDepth[i00]! * w00 + smoothDepth[i01]! * w01 + smoothDepth[i10]! * w10 + smoothDepth[i11]! * w11;
      const inExisting = smoothstep(0.03, 0.08, localDepth);
      // Inside the foot span protect the object's body (`below` or outside `thingMask`); beside the foot allow plain
      // shadow-tail floor pixels (`inExisting`) where `dShaded` distinguishes floor from handles or cords.
      const allowed = rim >= 0 ? Math.max(below, notThing) : Math.max(notThing, inExisting);
      if (allowed <= 0.01) continue;

      linearToEye(LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!, own, 0);
      const e0 = exp0[i00]! * w00 + exp0[i01]! * w01 + exp0[i10]! * w10 + exp0[i11]! * w11;
      const e1 = exp1[i00]! * w00 + exp1[i01]! * w01 + exp1[i10]! * w10 + exp1[i11]! * w11;
      const e2 = exp2[i00]! * w00 + exp2[i01]! * w01 + exp2[i10]! * w10 + exp2[i11]! * w11;
      const dShaded = Math.hypot(e0 - own[0]!, e1 - own[1]!, e2 - own[2]!);
      let unlike = dShaded;
      if (inExisting <= 0.5) {
        const u0 = unsh0[i00]! * w00 + unsh0[i01]! * w01 + unsh0[i10]! * w10 + unsh0[i11]! * w11;
        const u1 = unsh1[i00]! * w00 + unsh1[i01]! * w01 + unsh1[i10]! * w10 + unsh1[i11]! * w11;
        const u2 = unsh2[i00]! * w00 + unsh2[i01]! * w01 + unsh2[i10]! * w10 + unsh2[i11]! * w11;
        unlike = Math.min(dShaded, Math.hypot(u0 - own[0]!, u1 - own[1]!, u2 - own[2]!));
      }
      const match = Math.min(1, Math.max(0, (UNLIKE + grainTol - unlike) * invSpan));
      shares[idx] = Math.round(allowed * match * SHARE_SCALE);
      darks[idx] = Math.min(65535, Math.round(dark * DARK_SCALE));
    }
  }

  // Anti-halo seam pass for mixed edge pixels between the thing and its shadow (same mechanism as `castShadow.ts`).
  const seen = (x: number, y: number, c: number): number => LINEAR[photo.data[((y + rect.y) * photo.width + x + rect.x) * 4 + c]!]!;
  const mixed = (i: number): number => {
    const x = i % rw, y = (i / rw) | 0;
    let most = 0;
    const ownShare = shares[i]! / SHARE_SCALE;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (Math.min(x, y) < 2 || x + 2 >= rw || y + 2 >= rh) continue;
      const beside = shares[i + dy * rw + dx]! / SHARE_SCALE;
      if (beside <= Math.max(most, ownShare)) continue;
      let up = 0, all = 0;
      for (let c = 0; c < 3; c += 1) {
        const thing = seen(x - 2 * dx, y - 2 * dy, c), way = seen(x + 2 * dx, y + 2 * dy, c) - thing;
        up += (seen(x, y, c) - thing) * way; all += way * way;
      }
      most = Math.max(most, beside * Math.min(1, Math.max(0, up / (all || 1))));
    }
    return most;
  };

  let any = false;
  for (let i = 0; i < shares.length; i += 1) {
    const at = i * 4, darkQ = darks[i]!;
    if (!darkQ) { data[at + 3] = 0; continue; }
    const share = Math.max(shares[i]! / SHARE_SCALE, mixed(i));
    if (share <= 0) { data[at + 3] = 0; continue; }
    const by = 2 ** (-(darkQ / DARK_SCALE) * share);
    for (let c = 0; c < 3; c += 1) data[at + c] = toByteFast(LINEAR[data[at + c]!]! * by);
    any = true;
  }

  return any
    ? { say: 'Made the existing shadow stronger without adding a second direction of light.', patch: { rect, data }, path: line, numbers: { moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } }
    : nothing('Could not strengthen the existing shadow there.');
}
