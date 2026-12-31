/** A picture as whoever works at the desk sees it: whole or one place, with a ruler. It counts in the picture's own pixels, and under front 4 in those of the whole picture as it is shown (seenUnit.ts). */
import { onSquares } from '@/lib/automation/askChain/shown';
import { blank, cut, isEmpty, scaled, sized, whole, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { seenEdge, unitOf, type CountedAs } from '@/lib/automation/programBox/seenUnit';

/** The longest side of a view, and of one of several side by side. A small place is enlarged, at most so many times. */
export const VIEW_EDGE = 1000, BESIDE_EDGE = 720;
const MOST_TIMES = 8, TICKS = 9;
/** A result is judged as its owner sees it, so it is enlarged no further than this; a photo is, for points are read off it. */
export const RESULT_TIMES = 2;
/** A line over the photo: larger than this, one that runs a pixel beside the edge looks wrong, and nobody sees it in the result. */
export const LINE_TIMES = 3;
/** What is only a little too large for a view is shown in its own size: made smaller by a tenth, places read off the picture and not off the ruler are wrong by a tenth, and nobody notices. A picture of more pixels than these a model gets smaller all the same. */
const NEARLY = 0.8, TAKEN_WHOLE = 1_050_000;
/** How large a place is shown. One that begins where the picture does, and nearly fills the view, is shown as it is, too: there a pixel of the view is the same pixel of the picture, for whoever types what they see and leaves the ruler aside. */
export const timesOf = ({ bottom, left, right, top }: Box, edge: number, most = MOST_TIMES): number => {
  const by = edge / Math.max(right - left, bottom - top), isAsItIs = by > 1 ? !left && !top && by < 2 : by >= NEARLY && (right - left) * (bottom - top) <= TAKEN_WHOLE;
  return isAsItIs ? 1 : Math.min(most, by);
};
/** How large it is shown. Under front 4 a whole picture is as large as its ruler counts, wherever it is shown: a place read off the picture itself is the place on a line. A part of it is enlarged as far as the view goes. */
export function shownTimes({ height, width }: Pick<Pixels, 'height' | 'width'>, box: Box, edge: number, most = MOST_TIMES, counted: CountedAs = 'own'): number {
  if (counted === 'own') return timesOf(box, edge, most);
  const isWhole = !box.left && !box.top && box.right === width && box.bottom === height;
  return isWhole ? Math.min(1, seenEdge(counted) / Math.max(width, height)) : Math.min(most, edge / Math.max(box.right - box.left, box.bottom - box.top));
}
/** A color that no goods have. To those who look, green ground around a thing is old ground that was left over, and they cut it away: what is shown to them stands on squares (`onSquares`). Only the page of front 3 still says green, so its desk shows it. */
const CLEAR = [0, 220, 60];
const DIGITS = ['69996', '26227', '69127', '61216', '99711', '78617', '68696', '71244', '69696', '69716'];
const TIMES = 3, ADVANCE = 5 * TIMES, BAND = 5 * TIMES + 6, SIDE = 4 * ADVANCE + 10;

/** Numbers of four by five dots; a font would need a canvas, and this works wherever the desk does. */
export function writeNumber(to: Pixels, value: number, left: number, top: number): void {
  for (const [n, sign] of [...value.toString()].entries()) for (const [row, bits] of [...DIGITS[Number(sign)]!].entries()) for (let bit = 0; bit < 4; bit += 1) if (parseInt(bits, 16) >> (3 - bit) & 1) {
    for (let y = 0; y < TIMES; y += 1) for (let x = 0; x < TIMES; x += 1) { const px = left + n * ADVANCE + bit * TIMES + x, py = top + row * TIMES + y; if (px >= 0 && py >= 0 && px < to.width && py < to.height) to.data.set([255, 255, 255, 255], (py * to.width + px) * 4); }
  }
}
function stepFor(length: number): number {
  const raw = length / TICKS, ten = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
  return Math.max(1, ([1, 2, 5, 10].find((one) => one * ten >= raw) ?? 10) * ten);
}
/** On the green where it is clear: to measure, for no gray of a photo is taken for clear then. */
export function onGreen({ data, height, width }: Pixels): Pixels {
  const out = new Uint8ClampedArray(data);
  for (let at = 0; at < out.length; at += 4) { const a = out[at + 3]! / 255; if (a < 1) { for (let c = 0; c < 3; c += 1) out[at + c] = out[at + c]! * a + CLEAR[c]! * (1 - a); out[at + 3] = 255; } }
  return { width, height, data: out };
}

/** The box that is shown: inside of the picture, and never empty. */
export const placeOf = (at: readonly number[] | null | undefined, picture: Pixels): Box => {
  if (!at || at.length !== 4) return whole(picture);
  const [a, b, c, d] = at as [number, number, number, number], box = within({ left: Math.min(a, c), top: Math.min(b, d), right: Math.max(a, c), bottom: Math.max(b, d) }, picture);
  return isEmpty(box) ? whole(picture) : box;
};

/** The rim of a mask as a thin line over what is shown, so that one sees whether it runs where the thing ends. And where it fades out farther than `FAR` pixels, a second one at its faint end: a haze that half a cover does not show. */
const LINE = [255, 0, 200], FAINT_LINE = [0, 220, 255], HALF = 127, FAINT = 20, FAR = 2;
function lineOver(shown: Pixels, mask: Pixels, box: Box): void {
  const kx = (box.right - box.left) / shown.width, ky = (box.bottom - box.top) / shown.height;
  const coverAt = (x: number, y: number): number => { const u = Math.min(box.right - 1, Math.max(box.left, x)), v = Math.min(box.bottom - 1, Math.max(box.top, y)), at = (v * mask.width + u) * 4; return mask.data[at]! * mask.data[at + 3]! / 255; };
  const column = (x: number): number => box.left + Math.floor(x * kx), line = (y: number): number => box.top + Math.floor(y * ky);
  const draw = (least: number, color: readonly number[], isMeant: (x: number, y: number) => boolean = () => true): void => {
    const isIn = (x: number, y: number): boolean => coverAt(column(x), line(y)) >= least;
    for (let y = 0; y < shown.height; y += 1) for (let x = 0; x < shown.width; x += 1) if (!isIn(x, y) && ((x > 0 && isIn(x - 1, y)) || (x < shown.width - 1 && isIn(x + 1, y)) || (y > 0 && isIn(x, y - 1)) || (y < shown.height - 1 && isIn(x, y + 1))) && isMeant(column(x), line(y))) shown.data.set(color, (y * shown.width + x) * 4);
  };
  const isFar = (x: number, y: number): boolean => { for (let v = -FAR; v <= FAR; v += 1) for (let u = -FAR; u <= FAR; u += 1) if (coverAt(x + u, y + v) >= HALF) return false; return true; };
  draw(FAINT, FAINT_LINE, isFar);
  draw(HALF, LINE);
}
/** So much of the darkest and of the lightest is given up, and at most so many times the contrast. */
const GIVEN_UP = 0.1, MOST_CONTRAST = 8;
/** The same with its contrast raised: a patch, a ring or a straight seam in a filled place, too faint to be noticed, stands out. */
export function strong(from: Pixels): Pixels {
  const { data } = from, count = new Uint32Array(256), lightAt = (at: number): number => Math.round(data[at]! * 0.3 + data[at + 1]! * 0.59 + data[at + 2]! * 0.11), out = new Uint8ClampedArray(data);
  let all = 0, low = 0, high = 255;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { count[lightAt(at)]! += 1; all += 1; }
  for (let sum = count[0]!; low < 255 && sum <= all * GIVEN_UP; sum += count[low]!) low += 1;
  for (let sum = count[255]!; high > 0 && sum <= all * GIVEN_UP; sum += count[high]!) high -= 1;
  const by = Math.min(MOST_CONTRAST, 255 / Math.max(1, high - low)), middle = (low + high) / 2;
  if (by > 1) for (let at = 0; at < out.length; at += 4) for (let c = 0; c < 3; c += 1) out[at + c] = (data[at + c]! - middle) * by + 127.5;
  return { width: from.width, height: from.height, data: out };
}
/** One view with its ruler in a dark band below and on the right, so that the picture begins at 0, 0 of the view and no width of a band gets into a place that is read off it; `line`: a mask of the same size whose rim is drawn over it; `isStrong`: with its contrast raised; `most`: enlarged so many times at most; `counted`: what the ruler counts. */
export function ruled(from: Pixels, box: Box, edge: number, line?: Pixels, isStrong = false, most = MOST_TIMES, counted: CountedAs = 'own'): Pixels {
  const own = cut(from, box), seen = isStrong ? strong(own) : own, part = counted === 'own' ? onGreen(seen) : seen, by = shownTimes(from, box, edge, most, counted), one = unitOf(from, counted);
  const shown = onSquares(by === 1 ? part : by < 1 ? scaled(part, Math.round(Math.max(part.width, part.height) * by)) : sized(part, { width: Math.round(part.width * by), height: Math.round(part.height * by) }));
  if (line) lineOver(shown, line, box);
  const out = blank(shown.width + SIDE, shown.height + BAND), kx = shown.width / part.width, ky = shown.height / part.height;
  for (let at = 0; at < out.data.length; at += 4) out.data.set([40, 40, 40, 255], at);
  for (let y = 0; y < shown.height; y += 1) out.data.set(shown.data.subarray(y * shown.width * 4, (y + 1) * shown.width * 4), y * out.width * 4);
  const tick = (x: number, y: number): void => { if (x < out.width && y < out.height) out.data.set([255, 255, 255, 255], (y * out.width + x) * 4); };
  const acrossStep = stepFor(part.width / one), downStep = stepFor(part.height / one);
  for (let at = Math.ceil(box.left / one / acrossStep) * acrossStep; at * one < box.right; at += acrossStep) { const x = Math.round((at * one - box.left) * kx); for (let y = 0; y < BAND; y += 1) tick(x, shown.height + y); if (x + 3 + at.toString().length * ADVANCE < out.width) writeNumber(out, at, x + 3, shown.height + 4); }
  for (let at = Math.ceil(box.top / one / downStep) * downStep; at * one < box.bottom; at += downStep) { const y = Math.round((at * one - box.top) * ky); for (let x = 0; x < SIDE; x += 1) tick(shown.width + x, y); if (y + 3 + 5 * TIMES < out.height) writeNumber(out, at, shown.width + 5, y + 3); }
  return out;
}

export interface Difference { readonly picture: Pixels; /** Share of the pixels that are others, 0 to 1. */ readonly share: number; readonly box: Box | null }
/** What is not the same in two pictures of one size, light where it is most. */
export function difference(one: Pixels, other: Pixels, box: Box): Difference {
  const a = onGreen(one).data, b = onGreen(other).data, out = blank(one.width, one.height);
  let count = 0, left = Infinity, top = Infinity, right = -1, bottom = -1;
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) {
    const at = (y * one.width + x) * 4, d = Math.max(Math.abs(a[at]! - b[at]!), Math.abs(a[at + 1]! - b[at + 1]!), Math.abs(a[at + 2]! - b[at + 2]!)), light = Math.min(255, d * 5);
    out.data[at] = light; out.data[at + 1] = light; out.data[at + 2] = light; out.data[at + 3] = 255;
    if (d > 8) { count += 1; if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y; }
  }
  return { picture: out, share: count / Math.max(1, (box.right - box.left) * (box.bottom - box.top)), box: right < 0 ? null : { left, top, right: right + 1, bottom: bottom + 1 } };
}
