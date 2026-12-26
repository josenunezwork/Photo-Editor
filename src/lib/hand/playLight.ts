import { applyLight, matchLight } from './matchLight';
import { changedPatch, cutOut, layPatch, LINEAR, toByte } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { fadeOver, type HandCover } from './shape';
import type { HandPhoto } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

/** Stops by which the place under `cover` is lighter than what lies just around it. */
export function lighterThanAround(photo: HandPhoto, { rect, data }: HandCover): number {
  const inside: number[] = [], around: number[] = [], step = Math.max(1, Math.floor(Math.sqrt(rect.w * rect.h / 40_000)));
  const ring = fadeOver(data, rect.w, rect.h, Math.max(24, Math.min(rect.w, rect.h) * 0.3));
  for (let y = 0; y < rect.h; y += step) for (let x = 0; x < rect.w; x += step) {
    const i = y * rect.w + x, p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    const list = data[i]! > 0.75 ? inside : data[i]! < 0.02 && ring[i]! > 0.03 ? around : null;
    list?.push(Math.log2(Math.max(0.003, LINEAR[photo.data[p]!]! * 0.2126 + LINEAR[photo.data[p + 1]!]! * 0.7152 + LINEAR[photo.data[p + 2]!]! * 0.0722)));
  }
  const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
  return inside.length && around.length ? middle(inside) - middle(around) : 0;
}

export function playLight(task: HandTask): HandAnswer {
  const { photo, stroke } = task, { tool, area, soft, amount } = stroke, up = tool === 'lighten', { line, cover, mix, note, numbers } = strokeCover(task);
  if (!cover) return { say: OUTSIDE, patch: null, path: line };
  const { rect } = cover;
  numbers.lighterBefore = rounded(lighterThanAround(photo, cover));
  if (stroke.even) {
    const found = matchLight(photo, [{ points: line, width: area ? Math.max(8, soft) : stroke.size, area }], { like: stroke.like, bright: !up });
    if (!found) return { say: `Nothing ${up ? 'darker' : 'lighter'} than its surroundings was found under the stroke. Give "amount" instead of "even".`, patch: null, path: line, numbers };
    const copy = { width: found.rect.w, height: found.rect.h, data: cutOut(photo, found.rect) };
    applyLight(copy, { ...found, rect: { x: 0, y: 0, w: found.rect.w, h: found.rect.h } }, Math.min(1, amount));
    numbers.stops = rounded(found.step[0] * 0.2126 + found.step[1] * 0.7152 + found.step[2] * 0.0722);
    numbers.apartBefore = rounded(found.before); numbers.apartAfter = rounded(found.after);
    const patch = changedPatch(photo, found.rect, copy.data);
    if (patch) { const now = { ...photo, data: photo.data.slice() }; layPatch(now, patch); numbers.lighterAfter = rounded(lighterThanAround(now, cover)); }
    return { say: `Evened out the light.${note}`, patch, path: line, numbers };
  }
  const data = new Uint8ClampedArray(rect.w * rect.h * 4), most = up ? amount : -amount, all = 2 ** most;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = y * rect.w + x, v = cover.data[i]!;
    if (!(v > 0.002)) continue;
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4, shared = mix(i, (own) => [own[0] * all, own[1] * all, own[2] * all], 1), k = 2 ** (most * v);
    for (let c = 0; c < 3; c += 1) data[i * 4 + c] = shared ? shared[c]! : toByte(LINEAR[photo.data[p + c]!]! * k);
    data[i * 4 + 3] = 255;
  }
  numbers.lighterAfter = rounded(numbers.lighterBefore + most);
  return { say: `${up ? 'Lightened' : 'Darkened'} by ${rounded(amount)} stops.${note}`, patch: { rect, data }, path: line, numbers };
}
