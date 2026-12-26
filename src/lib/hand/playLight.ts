import { applyLight, matchLight } from './matchLight';
import { changedPatch, cutOut, layPatch, LINEAR, toByte } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { healBurnt } from './playHeal';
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

/** From this value on in all three colors the light has burnt out: the photo holds nothing there that could come back. */
const BURNT = 250;
/** Where so much of a place is burnt out, darkening it leaves a flat patch; less than that is only said, down to the second share. */
const LOST = 0.25, WORTH_SAYING = 0.02;
function burntShare(photo: HandPhoto, { rect, data }: HandCover): number {
  let all = 0, burnt = 0;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (data[y * rect.w + x]! > 0.5) {
    const p = ((y + rect.y) * photo.width + x + rect.x) * 4;
    all += 1;
    if (Math.min(photo.data[p]!, photo.data[p + 1]!, photo.data[p + 2]!) >= BURNT) burnt += 1;
  }
  return all && burnt / all;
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
    if (patch) return { say: 'The light has burnt out there and leaves nothing to darken, so the place was filled from its surroundings.', patch, path: line, numbers };
  }
  if (stroke.even) {
    const found = matchLight(photo, [{ points: line, width: area ? Math.max(8, soft) : stroke.size, area }], { bright: !up });
    if (!found) return { say: `Nothing ${up ? 'darker' : 'lighter'} than its surroundings was found under the stroke. Give "amount" instead of "even".`, patch: null, path: line, numbers };
    const copy = { width: found.rect.w, height: found.rect.h, data: cutOut(photo, found.rect) };
    applyLight(copy, { ...found, rect: { x: 0, y: 0, w: found.rect.w, h: found.rect.h }, from: { x: found.from.x - found.rect.x, y: found.from.y - found.rect.y } }, amount);
    numbers.stops = rounded((found.step[0] * 0.2126 + found.step[1] * 0.7152 + found.step[2] * 0.0722) * amount);
    const patch = changedPatch(photo, found.rect, copy.data);
    if (patch) { const now = { ...photo, data: photo.data.slice() }; layPatch(now, patch); numbers.lighterAfter = rounded(lighterThanAround(now, cover)); }
    return { say: `Evened out the light.${lost > WORTH_SAYING ? ' Part of it has burnt out and stays flat: heal that part.' : ''}${note}`, patch, path: line, numbers };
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
