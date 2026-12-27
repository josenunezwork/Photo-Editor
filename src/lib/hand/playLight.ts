import { applyLight, matchLight } from './matchLight';
import { changedPatch, cutOut, LINEAR, toByte, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { healBurnt } from './playHeal';
import { fadeOver, type HandCover } from './shape';
import type { HandPhoto } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

/** Stops by which the place under `cover` is lighter than what lies just around it. */
export function lighterThanAround(photo: HandPhoto, { rect, data }: HandCover, patch?: HandPatch | null): number {
  const inside: number[] = [], around: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 40_000)));
  const gw = Math.ceil(rect.w / step), gh = Math.ceil(rect.h / step);
  const small = step === 1 ? data : Float32Array.from({ length: gw * gh }, (_, i) => data[(Math.floor(i / gw) * step) * rect.w + (i % gw) * step]!);
  const ring = fadeOver(small, gw, gh, Math.max(24, Math.min(rect.w, rect.h) * 0.3) / step);
  const pr = patch?.rect;
  for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    const x = gx * step, y = gy * step, i = gy * gw + gx, px = x + rect.x, py = y + rect.y, p = (py * photo.width + px) * 4;
    if (photo.data[p + 3]! === 0) continue;
    const list = small[i]! > 0.75 ? inside : small[i]! < 0.02 && ring[i]! > 0.03 ? around : null;
    if (!list) continue;
    let r = photo.data[p]!, g = photo.data[p + 1]!, b = photo.data[p + 2]!;
    if (patch && pr && px >= pr.x && py >= pr.y && px < pr.x + pr.w && py < pr.y + pr.h) {
      const q = ((py - pr.y) * pr.w + px - pr.x) * 4, a = patch.data[q + 3]! / 255;
      if (a > 0) {
        const da = photo.data[p + 3]! / 255, outA = a + da * (1 - a);
        r = Math.round((patch.data[q]! * a + r * da * (1 - a)) / outA);
        g = Math.round((patch.data[q + 1]! * a + g * da * (1 - a)) / outA);
        b = Math.round((patch.data[q + 2]! * a + b * da * (1 - a)) / outA);
      }
    }
    list.push(Math.log2(Math.max(0.003, LINEAR[r]! * 0.2126 + LINEAR[g]! * 0.7152 + LINEAR[b]! * 0.0722)));
  }
  const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
  return inside.length && around.length ? middle(inside) - middle(around) : 0;
}

/** From this value on in all three colors the light has burnt out: the photo holds nothing there that could come back. */
const BURNT = 250;
/** Where so much of a place is burnt out, darkening it leaves a flat patch; less than that is only said, down to the second share. */
const LOST = 0.25, WORTH_SAYING = 0.02;
function burntShare(photo: HandPhoto, { rect, data }: HandCover): number {
  let all = 0, burnt = 0;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (data[y * rect.w + x]! > 0.5) {
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    if (!photo.data[p + 3]) continue;
    all += 1;
    if (Math.min(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!) >= BURNT) burnt += 1;
  }
  return all && burnt / all;
}

/** Up to here lightened values rise as asked; above it they lean towards white and never reach it. */
const KNEE = 0.75;
/** `v` (linear) lightened `k` times, its brightest parts rolled off: wool, wax and skin in the light keep their threads and pores. */
function lifted(v: number, k: number): number {
  if (k <= 1 || v * k <= KNEE || v >= 1) return Math.min(1, v * k);
  const head = 1 - KNEE, over = v < KNEE ? (v * k - KNEE) / head : (v - KNEE) / (1 - v) + v * (k - 1) / head;
  return KNEE + head * over / (1 + over);
}

export async function playLight(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke } = task, { tool, area, soft, amount } = stroke, up = tool === 'lighten', { line, cover, mix, note, numbers } = strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const { rect } = cover;
  numbers.lighterBefore = rounded(lighterThanAround(photo, cover));
  const lost = stroke.even && !up ? burntShare(photo, cover) : 0;
  if (lost > 0) numbers.burnt = rounded(lost);
  if (lost >= LOST) {
    const patch = await healBurnt(task, line);
    if (patch && patch !== 'too-large') return { say: 'The light has burnt out there and leaves nothing to darken, so the place was filled from its surroundings.', patch, path: line, numbers };
  }
  if (stroke.even) {
    const found = matchLight(photo, [{ points: line, width: area ? Math.max(8, soft) : stroke.size, area }], { bright: !up });
    if (!found) return { say: `Nothing ${up ? 'darker' : 'lighter'} than its surroundings was found under the stroke. Give "amount" instead of "even".`, patch: null, path: line, numbers };
    const copy = { width: found.rect.w, height: found.rect.h, data: cutOut(photo, found.rect) };
    applyLight(copy, { ...found, rect: { x: 0, y: 0, w: found.rect.w, h: found.rect.h }, from: { x: found.from.x - found.rect.x, y: found.from.y - found.rect.y } }, amount);
    numbers.stops = rounded((found.step[0] * 0.2126 + found.step[1] * 0.7152 + found.step[2] * 0.0722) * amount);
    const patch = changedPatch(photo, found.rect, copy.data, true);
    if (patch) numbers.lighterAfter = rounded(lighterThanAround(photo, cover, patch));
    return { say: `Evened out the light.${lost > WORTH_SAYING ? ' Part of it has burnt out and stays flat: heal that part.' : ''}${note}`, patch, path: line, numbers };
  }
  // One factor for all three colors, from the brightest of them, so that no color shifts.
  const scaled = (r: number, g: number, b: number, k: number): readonly [number, number, number] => {
    const peak = Math.max(r, g, b), by = peak > 0 ? lifted(peak, k) / peak : k;
    return [r * by, g * by, b * by];
  };
  const data = new Uint8ClampedArray(rect.w * rect.h * 4), most = up ? amount : -amount, all = 2 ** most;
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = y * rect.w + x, v = cover.data[i]!;
    if (!(v > 0.002)) continue;
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4, srcA = photo.data[p + 3]!;
    if (srcA === 0) continue;
    const shared = srcA === 255 ? mix(i, (own) => scaled(own[0], own[1], own[2], all), 1) : null;
    const k = srcA === 255 ? 2 ** (most * v) : all, alpha = srcA === 255 ? 255 : Math.round(v * srcA);
    if (alpha === 0) continue;
    if (shared) for (let c = 0; c < 3; c += 1) data[i * 4 + c] = shared[c]!;
    else {
      const out = scaled(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!, k);
      for (let c = 0; c < 3; c += 1) data[i * 4 + c] = toByte(out[c]!);
    }
    data[i * 4 + 3] = alpha; any = true;
  }
  if (!any) return { say: 'Nothing opaque lay under the path.', patch: null, path: line, numbers };
  const patch = { rect, data };
  numbers.lighterAfter = rounded(up ? lighterThanAround(photo, cover, patch) : numbers.lighterBefore + most);
  return { say: `${up ? 'Lightened' : 'Darkened'} by ${rounded(amount)} stops.${note}`, patch, path: line, numbers };
}
