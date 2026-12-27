/**
 * Refines object-finder outlines for Color an Old Photo: prefers full walls/tables/groves over seamless internal
 * fragments, and closes gray cutout halos right beside loose hair on portrait backgrounds without spilling onto
 * non-person objects, accessories, or solid hair cores.
 */
import { adaptCoverSoftness } from '@/lib/hand/naturalTint';
import { LINEAR } from '@/lib/hand/patch';
import { fadeOver, type HandCover } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';

import { coverArea, fillsGround } from './coverUnder';
import type { PersonClassMaps } from './segmentClickedThing';

export const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));

export const lumaAt = (data: ArrayLike<number>, p: number): number =>
  Math.cbrt(LINEAR[data[p]!]! * 0.2126 + LINEAR[data[p + 1]!]! * 0.7152 + LINEAR[data[p + 2]!]! * 0.0722);

export function sampleMap(map: Uint8Array, mw: number, mh: number, nx: number, ny: number): number {
  const x = clamp(nx * mw - 0.5, 0, mw - 1), y = clamp(ny * mh - 0.5, 0, mh - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(mw - 1, x0 + 1), y1 = Math.min(mh - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  return ((map[y0 * mw + x0]! * (1 - fx) + map[y0 * mw + x1]! * fx) * (1 - fy)
    + (map[y1 * mw + x0]! * (1 - fx) + map[y1 * mw + x1]! * fx) * fy) / 255;
}

const coverVal = ({ rect, data }: HandCover, x: number, y: number): number => {
  const cx = x - rect.x, cy = y - rect.y;
  return cx >= 0 && cy >= 0 && cx < rect.w && cy < rect.h ? data[cy * rect.w + cx]! : 0;
};

/**
 * Picks between `found.part` and `found.whole` on a click: keeps `part` for a distinct crisp object inside a larger
 * group, but promotes `whole` when `part` is only a seamless gradient/shadow/foliage fragment of a larger surface.
 */
export function chooseFoundCover(
  photo: HandPhoto,
  found: { readonly part: HandCover | null; readonly whole: HandCover | null } | null | undefined,
  wantsMore: boolean,
): HandCover | null {
  if (!found) return null;
  if (wantsMore) return found.whole ?? found.part;
  const { part, whole } = found;
  if (!part || !whole) return part ?? whole;
  const partArea = coverArea(part), wholeArea = coverArea(whole);
  if (partArea >= 0.75 * wholeArea) return part;

  // Measure the luminance step across the internal cut dividing `part` from `whole \ part`.
  const { rect } = part;
  const partStep = Math.max(1, Math.floor(Math.sqrt((rect.w * rect.h) / 14_000)));
  let cutGradSum = 0, cutCnt = 0, partLSum = 0, partN = 0;

  for (let y = 0; y < rect.h; y += partStep) {
    const py = rect.y + y;
    for (let x = 0; x < rect.w; x += partStep) {
      const px = rect.x + x;
      if (part.data[y * rect.w + x]! < 0.5 || coverVal(whole, px, py) < 0.5) continue;
      const L = lumaAt(photo.data, (py * photo.width + px) * 4);
      partLSum += L;
      partN += 1;
      if (px < 2 || py < 2 || px >= photo.width - 2 || py >= photo.height - 2) continue;
      for (const [dx, dy] of [[partStep, 0], [-partStep, 0], [0, partStep], [0, -partStep]] as const) {
        const nx = px + dx, ny = py + dy;
        if (coverVal(part, nx, ny) < 0.5 && coverVal(whole, nx, ny) >= 0.5) {
          const L2 = lumaAt(photo.data, (ny * photo.width + nx) * 4);
          cutGradSum += Math.abs(L - L2);
          cutCnt += 1;
          break;
        }
      }
    }
  }
  if (cutCnt < 6 || !partN) return part;
  const cutGrad = cutGradSum / cutCnt;
  if (fillsGround(whole, photo) && cutGrad < 0.068) return whole;

  // Sample `whole \ part` across `whole.rect` (not just `part.rect`) so tight rectangular parts cannot vacuously match.
  const wRect = whole.rect;
  const wholeStep = Math.max(1, Math.floor(Math.sqrt((wRect.w * wRect.h) / 14_000)));
  let restLSum = 0, restN = 0;
  for (let y = 0; y < wRect.h; y += wholeStep) {
    const py = wRect.y + y;
    for (let x = 0; x < wRect.w; x += wholeStep) {
      const px = wRect.x + x;
      if (whole.data[y * wRect.w + x]! >= 0.5 && coverVal(part, px, py) < 0.5) {
        restLSum += lumaAt(photo.data, (py * photo.width + px) * 4);
        restN += 1;
      }
    }
  }
  if (restN > 10 && cutGrad < 0.052 && Math.abs(partLSum / partN - restLSum / restN) < 0.085) return whole;
  return part;
}

/**
 * Closes the gray halo an object finder leaves right beside loose hair on a portrait wall/bokeh ground, and applies
 * edge-aware softness so out-of-focus edges turn soft instead of showing a hard rim.
 */
export function refineOutlinedCover(
  photo: HandPhoto,
  cover: HandCover,
  person: PersonClassMaps | null | undefined,
  scale: number,
): HandCover {
  if (!person || !fillsGround(cover, photo)) return adaptCoverSoftness(photo, cover, scale);

  // Locate the bounding box of `person.hair` so halo expansion stays strictly within `reach` of hair and never
  // touches distant objects elsewhere in the frame.
  let minHx = person.width, minHy = person.height, maxHx = -1, maxHy = -1;
  for (let y = 0; y < person.height; y += 1) {
    const row = y * person.width;
    for (let x = 0; x < person.width; x += 1) {
      if (person.hair[row + x]! >= 64) {
        if (x < minHx) minHx = x;
        if (x > maxHx) maxHx = x;
        if (y < minHy) minHy = y;
        if (y > maxHy) maxHy = y;
      }
    }
  }
  if (maxHx < minHx) return adaptCoverSoftness(photo, cover, scale);

  const long = Math.max(photo.width, photo.height);
  const reach = Math.max(6, Math.round(long * 0.038));
  const pad = reach * 2;
  const bx0 = Math.max(0, Math.floor((minHx * photo.width) / person.width) - pad);
  const by0 = Math.max(0, Math.floor((minHy * photo.height) / person.height) - pad);
  const bx1 = Math.min(photo.width, Math.ceil(((maxHx + 1) * photo.width) / person.width) + pad);
  const by1 = Math.min(photo.height, Math.ceil(((maxHy + 1) * photo.height) / person.height) + pad);

  const { rect } = cover;
  if (bx1 <= rect.x - reach || by1 <= rect.y - reach || bx0 >= rect.x + rect.w + reach || by0 >= rect.y + rect.h + reach) {
    return adaptCoverSoftness(photo, cover, scale);
  }

  const bw = bx1 - bx0, bh = by1 - by0;
  const own = new Float32Array(bw * bh);
  const light = new Float32Array(bw * bh);
  const hairMap = new Float32Array(bw * bh);

  for (let y = 0; y < bh; y += 1) {
    const py = by0 + y, ny = (py + 0.5) / photo.height;
    const cy = py - rect.y;
    for (let x = 0; x < bw; x += 1) {
      const px = bx0 + x, nx = (px + 0.5) / photo.width;
      const cx = px - rect.x;
      const i = y * bw + x;
      const v = cx >= 0 && cy >= 0 && cx < rect.w && cy < rect.h ? cover.data[cy * rect.w + cx]! : 0;
      own[i] = v;
      light[i] = lumaAt(photo.data, (py * photo.width + px) * 4) * v;
      hairMap[i] = sampleMap(person.hair, person.width, person.height, nx, ny);
    }
  }

  const near = fadeOver(own, bw, bh, reach * 1.7);
  const meanLight = fadeOver(light, bw, bh, reach * 1.7, true);
  const nearHair = fadeOver(hairMap, bw, bh, reach * 1.7);

  let expX0 = rect.x, expY0 = rect.y, expX1 = rect.x + rect.w, expY1 = rect.y + rect.h;
  const patch = own.slice();
  let changed = false;

  for (let y = 0; y < bh; y += 1) {
    const py = by0 + y, ny = (py + 0.5) / photo.height;
    for (let x = 0; x < bw; x += 1) {
      const i = y * bw + x;
      if (own[i]! >= 0.99 || near[i]! < 0.06 || nearHair[i]! < 0.04) continue;
      // Protect solid hair cores, skin, clothes, and accessories (hats, glasses) from background bleed.
      const hairP = hairMap[i]!;
      if (hairP >= 0.55) continue;
      const px = bx0 + x, nx = (px + 0.5) / photo.width;
      const solidPerson = sampleMap(person.faceSkin, person.width, person.height, nx, ny)
        + sampleMap(person.bodySkin, person.width, person.height, nx, ny)
        + sampleMap(person.clothes, person.width, person.height, nx, ny)
        + sampleMap(person.accessories, person.width, person.height, nx, ny);
      if (solidPerson >= 0.35) continue;
      const bgL = meanLight[i]! / near[i]!;
      const pixL = lumaAt(photo.data, (py * photo.width + px) * 4);
      const off = Math.abs(pixL - bgL);
      const fill = clamp((0.085 - off) / 0.035)
        * clamp((near[i]! - 0.06) / 0.22)
        * clamp((nearHair[i]! - 0.04) / 0.16)
        * clamp((0.55 - hairP) / 0.25);
      if (fill > patch[i]!) {
        patch[i] = fill;
        changed = true;
        if (px < expX0) expX0 = px;
        if (px + 1 > expX1) expX1 = px + 1;
        if (py < expY0) expY0 = py;
        if (py + 1 > expY1) expY1 = py + 1;
      }
    }
  }

  if (!changed) return adaptCoverSoftness(photo, cover, scale);
  const outW = expX1 - expX0, outH = expY1 - expY0;
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < rect.h; y += 1) {
    out.set(cover.data.subarray(y * rect.w, (y + 1) * rect.w), (rect.y + y - expY0) * outW + rect.x - expX0);
  }
  for (let y = 0; y < bh; y += 1) {
    const py = by0 + y;
    if (py < expY0 || py >= expY1) continue;
    const dstRow = (py - expY0) * outW, srcRow = y * bw;
    for (let x = 0; x < bw; x += 1) {
      const px = bx0 + x;
      if (px < expX0 || px >= expX1) continue;
      const v = patch[srcRow + x]!;
      const d = dstRow + px - expX0;
      if (v > out[d]!) out[d] = v;
    }
  }
  return adaptCoverSoftness(photo, { rect: { x: expX0, y: expY0, w: outW, h: outH }, data: out }, scale);
}
