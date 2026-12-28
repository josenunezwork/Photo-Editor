import { linearLuma709 } from '@/lib/color/color';
import { carriedOn, readFootShadow, type FootShadowGrid, type FootShadowReading } from './existingShadow';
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

/**
 * Walks smoothly from the verified floor shadow (`shadeMask`) into adjacent floor cells that match neutral attenuated
 * `groundRgb` without crossing a sharp object edge, reclaiming any shadow tongues swallowed by `findThingMask` or
 * clipped by the floor cone so strengthening never leaves a pale wedge inside a soft shadow.
 */
function reclaimShadowLeak(
  photo: HandTask['photo'],
  { roi, w, h, kx, ky, footAt, floorTop, groundRgb, depthStops, shadeMask, thingMask, coveredMask }: FootShadowGrid,
  lowFloor: number,
): { readonly cleanDepth: Float32Array; readonly cleanThing: Uint8Array; readonly cleanCovered: Uint8Array } {
  const n = w * h;
  const obsEye = new Float32Array(n * 3);
  const obsStop = new Float32Array(n);
  const obsDist = new Float32Array(n);
  const expTmp = new Float32Array(3);
  const pw = photo.width, ph = photo.height, src = photo.data;
  for (let y = floorTop; y < h; y += 1) {
    const py0 = Math.min(ph - 1, Math.max(0, Math.floor(roi.y + (y + 0.25) * ky)));
    const py1 = Math.min(ph - 1, Math.max(0, Math.floor(roi.y + (y + 0.75) * ky)));
    for (let x = 0; x < w; x += 1) {
      const px0 = Math.min(pw - 1, Math.max(0, Math.floor(roi.x + (x + 0.25) * kx)));
      const px1 = Math.min(pw - 1, Math.max(0, Math.floor(roi.x + (x + 0.75) * kx)));
      const a = (py0 * pw + px0) * 4, b = (py0 * pw + px1) * 4, c = (py1 * pw + px0) * 4, d = (py1 * pw + px1) * 4;
      const pr = (LINEAR[src[a]!]! + LINEAR[src[b]!]! + LINEAR[src[c]!]! + LINEAR[src[d]!]!) * 0.25;
      const pg = (LINEAR[src[a + 1]!]! + LINEAR[src[b + 1]!]! + LINEAR[src[c + 1]!]! + LINEAR[src[d + 1]!]!) * 0.25;
      const pb = (LINEAR[src[a + 2]!]! + LINEAR[src[b + 2]!]! + LINEAR[src[c + 2]!]! + LINEAR[src[d + 2]!]!) * 0.25;
      const i = y * w + x;
      linearToEye(pr, pg, pb, obsEye, i * 3);
      const gr = groundRgb[0][i]!, gg = groundRgb[1][i]!, gb = groundRgb[2][i]!;
      const gl = Math.max(0.0008, linearLuma709(gr, gg, gb));
      const pl = Math.max(0.0008, linearLuma709(pr, pg, pb));
      const stop = Math.max(0, -Math.log2(pl / gl));
      obsStop[i] = stop;
      const atten = 2 ** (-stop);
      linearToEye(gr * atten, gg * atten, gb * atten, expTmp, 0);
      obsDist[i] = Math.hypot(expTmp[0]! - obsEye[i * 3]!, expTmp[1]! - obsEye[i * 3 + 1]!, expTmp[2]! - obsEye[i * 3 + 2]!);
    }
  }
  // Protect solid upper object bodies (descending unbroken from `floorTop` inside `thingMask`, stopping a few cells
  // above the resting foot curve) so shaded white/neutral objects (ceramic lamp, ribbed vase) stay untouched while
  // floor shadow tongues beside a foot or below a handle are reclaimed cleanly right up to the curved rim.
  const solidBody = new Uint8Array(n);
  const topRow = Math.max(0, floorTop - 1) * w;
  for (let x = 0; x < w; x += 1) {
    const fy = footAt[x]!;
    if (fy < 0) continue;
    // Bridge narrow vertical flute/highlight gaps at `floorTop` (e.g. ribbed vase) without leaking past the object.
    let above = false;
    for (let dx = -2; dx <= 2; dx += 1) {
      const nx = x + dx;
      if (nx >= 0 && nx < w && thingMask[topRow + nx]) { above = true; break; }
    }
    if (!above) continue;
    const stopY = Math.min(h - 1, Math.floor(fy - 2));
    let sawColor = false;
    for (let y = floorTop; y <= stopY; y += 1) {
      const idx = y * w + x;
      if (!thingMask[idx] && !(x > 0 && thingMask[idx - 1] && x + 1 < w && thingMask[idx + 1])) break;
      if (obsDist[idx]! > 0.14) sawColor = true;
      // After descending through a colored object (e.g. terracotta mug/handle), stop where neutral floor shadow resumes.
      if (sawColor && obsStop[idx]! >= 0.12 && obsDist[idx]! <= 0.068) break;
      solidBody[idx] = 1;
    }
  }
  const cleanDepth = depthStops.slice();
  const cleanThing = thingMask.slice();
  const cleanCovered = coveredMask.slice();
  const visited = new Uint8Array(n);
  const queue: number[] = [];
  for (let i = 0; i < n; i += 1) if (shadeMask[i]) { visited[i] = 1; queue.push(i); }
  const minStop = Math.max(0.02, lowFloor);
  for (let head = 0; head < queue.length; head += 1) {
    const i = queue[head]!, x = i % w, y = (i - x) / w;
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, y > floorTop ? i - w : -1, y + 1 < h ? i + w : -1]) {
      if (j < 0 || visited[j] || solidBody[j]) continue;
      const stop = obsStop[j]!;
      if (stop < minStop || stop > 2.4 || obsDist[j]! > 0.068) continue;
      if (stop > obsStop[i]! + 0.35) continue;
      const step = Math.hypot(obsEye[j * 3]! - obsEye[i * 3]!, obsEye[j * 3 + 1]! - obsEye[i * 3 + 1]!, obsEye[j * 3 + 2]! - obsEye[i * 3 + 2]!);
      if (step > 0.042) continue;
      visited[j] = 1;
      cleanThing[j] = 0;
      cleanCovered[j] = 0;
      if (stop > cleanDepth[j]!) cleanDepth[j] = stop;
      queue.push(j);
    }
  }
  return { cleanDepth, cleanThing, cleanCovered };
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

  const { roi, w, h, kx, ky, foot, footAt, footLeft, footRight, footWidth, groundRgb, noiseStops } = grid;
  const n = w * h;
  const lowFloor = Math.max(0.012, noiseStops * 1.4);

  // Reclaim any smooth neutral floor-shadow cells connected to `shadeMask` that `findThingMask`'s border flood or
  // `inFloorCone` clipped (e.g. a soft shadow tongue next to a mug/vase/lamp), stopping at sharp object rims or non-floor hues.
  const { cleanDepth, cleanThing, cleanCovered } = reclaimShadowLeak(photo, grid, lowFloor);

  // Carry the shadow depth across the remaining dilated exclusion zone (`cleanCovered`) right up to `cleanThing`, so the
  // exclusion moat around the foot never creates an undarkened pale halo or detached dark crescent.
  const freeWeight = Float32Array.from(cleanCovered, (on) => (on ? 0 : 1));
  const filledDepth = carriedOn(cleanDepth, freeWeight, w, h);
  const smoothDepth = gauss(filledDepth, w, h, Math.max(0.8, Math.min(1.6, footWidth * 0.02)));

  // Scale strength by `stroke.amount` (default 1.5 -> 1.0x boost; 0.4..3.0 -> 0.27x..2.0x).
  const amountScale = Math.max(0.25, Math.min(2.2, stroke.amount / DEFAULT_STRENGTHEN_AMOUNT));
  const peak = Math.max(0.08, reading.strength);
  const targetAdd = (0.55 + 0.28 * Math.min(1.2, peak)) * amountScale;
  const boost = Math.min(4.2, targetAdd / peak);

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
  // Smoothly feather toward any ROI edge that lies strictly inside the photo so a clipped long cast shadow never shows a seam.
  const fadeL = roi.x > 0 ? Math.max(10, Math.round(w * 0.22)) : 0;
  const fadeR = roi.x + roi.w < photo.width ? Math.max(10, Math.round(w * 0.22)) : 0;
  const fadeT = roi.y > 0 ? Math.max(10, Math.round(h * 0.16)) : 0;
  const fadeB = roi.y + roi.h < photo.height ? Math.max(10, Math.round(h * 0.16)) : 0;
  const extraStops = new Float32Array(n);
  const maxExtra = 1.65 * amountScale;
  let minGx = w, maxGx = -1, minGy = h, maxGy = -1;
  for (let y = 0; y < h; y += 1) {
    let borderY = 1;
    if (fadeT > 0 && y < fadeT) borderY *= smoothstep(0, fadeT, y);
    if (fadeB > 0 && h - 1 - y < fadeB) borderY *= smoothstep(0, fadeB, h - 1 - y);
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const s = smoothDepth[i]!;
      const gate = smoothstep(lowFloor, lowFloor * 2.5, s);
      const body = s * boost * gate;
      // Keep any added contact crease tied to the foot where shade or object contact actually sits.
      const touch = crease ? crease[i]! * needContact * (0.25 + 0.75 * smoothstep(lowFloor * 0.5, lowFloor * 2.5, s)) : 0;
      const raw = body + touch;
      let border = borderY;
      if (fadeL > 0 && x < fadeL) border *= smoothstep(0, fadeL, x);
      if (fadeR > 0 && w - 1 - x < fadeR) border *= smoothstep(0, fadeR, w - 1 - x);
      const val = raw > 0 ? maxExtra * (1 - Math.exp(-raw / maxExtra)) * border : 0;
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
  const thingSmooth = gauss(Float32Array.from(cleanThing), w, h, 0.9);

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
      // Protect the object's body continuously across the whole width (`notThing` stays 0 on `thingMask`, never overridden beside the foot).
      const allowed = rim >= 0 ? Math.max(below, notThing) : notThing;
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
