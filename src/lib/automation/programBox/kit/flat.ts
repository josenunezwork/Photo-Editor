/**
 * A place that is hard to work on, brought into an easy form and back: a face at a slant or a round label (through.ts) lies flat and straight, and its light is
 * even, from one side to the other. What was changed goes back under the old light; every pixel that nobody changed is the photo's own, to the byte.
 */
import { linearToSrgbChannel } from '@/lib/color/color';
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import { cellsIn, fieldThrough, gridOf, lightOf, type Cells, type Field } from './evenField';
import type { Face } from './lettering/place';
import { maskOf } from './maskOf';
import { numbers } from './places';
import { checkedPicture, type Picture } from './pictures';
import type { PrintOptions } from './printOn';
import { meet, type Corner } from './straight';
import { openForm, type Form, type Opened } from './through';

export interface FlatHow { /** What lies in front of it and stays. */ readonly keep?: PrintOptions['keep']; /** false leaves the light in it. */ readonly light?: boolean }

const CALL = 'flat(photo, corners, (front, at) => …)', FACE = 0.93;
const areaOf = (all: readonly Corner[]): number => Math.abs(all.reduce((sum, [x, y], n) => { const [u, v] = all[(n + 1) % all.length]!; return sum + x * v - u * y; }, 0)) / 2;

/** The four corners of a face, from its mask: the hull with the fewest sides that hold all of it. Null when it has another shape. */
export function cornersOf(mask: { readonly data: Uint8Array; readonly width: number; readonly height: number }): Corner[] | null {
  const { data, height, width } = mask, points: Corner[] = [], every = Math.max(1, Math.floor(height / 600));
  let size = 0;
  for (let y = 0; y < height; y += every) { let first = -1, last = -1; for (let x = 0; x < width; x += 1) if (data[y * width + x]! >= 128) { if (first < 0) first = x; last = x; size += every; } if (first >= 0) points.push([first, y], [last + 1, y], [first, y + 1], [last + 1, y + 1]); }
  if (points.length < 12) return null;
  points.sort((one, other) => one[0] - other[0] || one[1] - other[1]);
  const half = (all: readonly Corner[]): Corner[] => { const out: Corner[] = []; for (const one of all) { while (out.length > 1) { const [a, b] = out.slice(-2) as [Corner, Corner]; if ((b[0] - a[0]) * (one[1] - a[1]) - (b[1] - a[1]) * (one[0] - a[0]) > 0) break; out.pop(); } out.push(one); } return out.slice(0, -1); };
  let hull = [...half(points), ...half([...points].reverse())];
  // The side goes whose neighbors, drawn on until they meet, add the least.
  while (hull.length > 4) {
    let best: { readonly add: number; readonly n: number; readonly at: Corner } | null = null;
    for (let n = 0; n < hull.length; n += 1) {
      const [a, b, c, d] = [0, 1, 2, 3].map((by) => hull[(n + by) % hull.length]!) as [Corner, Corner, Corner, Corner], at = meet([a, b], [c, d]), isOutside = (at[0] - b[0]) * (b[0] - a[0]) + (at[1] - b[1]) * (b[1] - a[1]) >= 0 && (at[0] - c[0]) * (c[0] - d[0]) + (at[1] - c[1]) * (c[1] - d[1]) >= 0, add = isOutside ? areaOf([b, at, c]) : Infinity;
      if (Number.isFinite(add) && (!best || add < best.add)) best = { add, n, at };
    }
    if (!best) return null;
    const { at, n } = best, gone = new Set([(n + 1) % hull.length, (n + 2) % hull.length]), first = (n + 1) % hull.length;
    hull = hull.flatMap((one, k) => (k === first ? [at] : gone.has(k) ? [] : [one]));
  }
  if (hull.length !== 4 || size < areaOf(hull) * FACE) return null;
  // Top left first, then round to the right.
  const from = hull.reduce((best, [x, y], n) => (x + y < hull[best]![0] + hull[best]![1] ? n : best), 0), round = [0, 1, 2, 3].map((n) => hull[(from + n) % 4]!), [a, b, , d] = round as [Corner, Corner, Corner, Corner];
  return (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) > 0 ? round : [round[0]!, round[3]!, round[2]!, round[1]!];
}

/** Corners are taken as they are: pulled to edges near them, those of a book cover went a tenth of its width astray, and for work that comes back by the same way a pixel more or less is no matter. */
function formOf(photo: Picture, place: unknown): Form {
  if (Array.isArray(place) && place.length === 6 && place.every((one) => numbers(one, 2))) return { round: place as unknown as Corner[] };
  if (Array.isArray(place) && place.length === 4 && place.every((one) => numbers(one, 2))) return { asGiven: place as unknown as Corner[] };
  if (numbers(place, 4)) { const [l, t, r, b] = place as unknown as [number, number, number, number]; return { asGiven: [[l, t], [r, t], [r, b], [l, b]] }; }
  const corners = typeof place === 'object' && place !== null ? cornersOf(maskOf(photo, place)) : null;
  if (!corners) throw new Error(`${CALL}: a place is the 4 corners of a face (top left, top right, bottom right, bottom left) or, on a round body, 6 points: the same corners with the middle of its top edge and of its bottom edge between them. ${place && typeof place === 'object' && !Array.isArray(place) ? 'This thing has no four corners, so give its points.' : ''}`.trim());
  return { asGiven: corners };
}

/** Cells of the working picture; a cell is bare ground when it is so near to the light laid through them, as a logarithm, and at least so many of them have to be. */
const EDGE = 110, NEAR = 0.07, TINT = 0.05, BARE = 0.3, /** Light that differs by less than this from side to side is even already. */ UNEVEN = 0.05, /** Of all cells that are like it. */ STARTS = [0.12, 0.3, 0.5, 0.7, 0.88];
/** The light on a face, told from what is printed on it: the ground is what most of it has, wherever its light changes slowly. Null when no such ground is there, or its light is even. */
export function lightOn(picture: Picture, isRound: boolean): Field | null {
  const cells: Cells = cellsIn(picture, EDGE), { h, logs, w } = cells, count = w * h, across = isRound ? 4 : 2, all = Float32Array.from({ length: count }, (_, p) => lightOf(logs, p)), order = [...all.keys()].sort((a, b) => all[a]! - all[b]!);
  let best: { readonly field: Field; readonly share: number } | null = null;
  for (const start of STARTS) {
    const seed = order[Math.floor(count * start)]!, weights = new Float32Array(count), plain = [0, 0, 0];
    let field: Field | null = null, share = 0;
    for (let turn = 0; turn < 7; turn += 1) {
      const loose = Math.max(1, 5 - turn);
      let sum = 0;
      for (let p = 0; p < count; p += 1) {
        const u = (p % w + 0.5) / w, v = (Math.floor(p / w) + 0.5) / h;
        for (let c = 0; c < 3; c += 1) plain[c] = logs[p * 3 + c]! - (field ? field.log(u, v, c) : logs[seed * 3 + c]!);
        const off = lightOf(plain, 0) / (NEAR * loose), tint = Math.hypot(plain[0]! - plain[1]!, plain[2]! - plain[1]!) / (TINT * Math.min(2.5, loose));
        weights[p] = Math.abs(off) < 1 && tint < 1 ? (1 - off * off) * (1 - tint * tint) : 0;
        if (weights[p]) sum += 1;
      }
      if (sum < count * 0.04) break;
      share = sum / count;
      field = fieldThrough(cells, weights, turn < 2 ? 1 : across, turn < 2 ? 1 : 2);
    }
    if (field && (!best || share > best.share + 0.02)) best = { field, share };
  }
  if (!best || best.share < BARE) return null;
  const { field } = best, lights = [0.04, 0.27, 0.5, 0.73, 0.96].flatMap((v) => [0.04, 0.27, 0.5, 0.73, 0.96].map((u) => lightOf([0, 1, 2].map((c) => field.log(u, v, c)), 0)));
  return Math.max(...lights) - Math.min(...lights) > UNEVEN ? field : null;
}

const shownOf = (light: number): number => 255 * linearToSrgbChannel(Math.min(1, Math.max(0, light)));
/** Linear light to bytes by a table along the square root, where the curve is nearly straight. */
const FINE = 4096, SHOWN = Float32Array.from({ length: FINE + 2 }, (_, n) => shownOf((n / FINE) ** 2)), quickly = (light: number): number => SHOWN[Math.round(Math.sqrt(light < 0 ? 0 : light > 1 ? 1 : light) * FINE)]!;

/** The same picture under light of one strength, and the way back for what was changed in it. */
export function inEvenLight(picture: Picture, field: Field): { readonly picture: Picture; readonly back: (edited: Picture) => Picture } {
  const { data, height, width } = picture, middle = [0, 1, 2].map((c) => { let sum = 0; for (let j = 0; j < 9; j += 1) for (let i = 0; i < 9; i += 1) sum += field.log((i + 0.5) / 9, (j + 0.5) / 9, c) / 81; return Math.exp(sum); }), { row } = gridOf((u, v, c) => middle[c]! / Math.max(1e-4, field.at(u, v, c)), 32), by = new Float32Array(width * 3), even = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) { row((y + 0.5) / height, width, by); for (let x = 0; x < width; x += 1) { const at = (y * width + x) * 4; for (let c = 0; c < 3; c += 1) even[at + c] = quickly(LINEAR[data[at + c]!]! * by[x * 3 + c]!); even[at + 3] = data[at + 3]!; } }
  return { picture: { ...picture, data: even }, back: (edited) => {
    const { data: now } = checkedPicture(edited), out = data.slice();
    if (edited.width !== width || edited.height !== height) return edited;
    for (let y = 0; y < height; y += 1) {
      row((y + 0.5) / height, width, by);
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4, a = now[at + 3]! / 255;
        for (let c = 0; c < 3; c += 1) { const made = even[at + c]! + (now[at + c]! - even[at + c]!) * a; if (Math.abs(made - even[at + c]!) >= 0.5) out[at + c] = quickly(LINEAR[Math.round(made)]! / by[x * 3 + c]!); }
      }
    }
    return { ...edited, data: out };
  } };
}

/** A place that reaches past the corners would be cut off there without a word, and half a line of print is not found. */
const PAST = 0.02;
const insideOnly = ({ at, from, picture: { height, width } }: Opened): Opened['at'] => (place) => {
  const all = numbers(place, 4) ? [[place[0], place[1]], [place[2], place[1]], [place[2], place[3]], [place[0], place[3]]] : (Array.isArray(place[0]) ? place : [place]) as number[][], corners = [[0, 0], [width, 0], [width, height], [0, height]].map((one) => from(one) as number[]), long = Math.max(...corners.map((one, n) => Math.hypot(one[0]! - corners[(n + 1) % 4]![0]!, one[1]! - corners[(n + 1) % 4]![1]!)));
  if (all.some((one) => { const back = from(at(one)) as number[]; return Math.hypot(back[0]! - one[0]!, back[1]! - one[1]!) > long * PAST; })) throw new Error(`${CALL}: the place ${JSON.stringify(place)} reaches past the corners of the face, so a part of it would be missing. Give corners farther out, or a smaller place.`);
  return at(place);
};

export interface FlatOpened extends Opened { /** The light on it was uneven, and is even in the working picture. */ readonly isLit: boolean }
export function openFlat(photo: Picture, place: unknown, { light = true }: FlatHow = {}): FlatOpened {
  const form = formOf(checkedPicture(photo), place), whole = openForm(photo, form), opened = { ...whole, at: insideOnly(whole) }, field = light ? lightOn(opened.picture, 'round' in form) : null;
  const faced = (picture: Picture): Face => ({ ...picture, isFace: true });
  if (!field) return { ...opened, isLit: false, picture: faced(opened.picture) };
  const lit = inEvenLight(opened.picture, field);
  return { ...opened, isLit: true, picture: faced(lit.picture), back: (edited, keep) => opened.back(lit.back(edited), keep) };
}

export type FlatWork = (front: Picture, at: Opened['at']) => unknown;
/** `work` gets the place as a picture, seen from the front in even light, and gives it back edited. `at`: a place of the photo in it. Without `work` its parts come back: `picture`, `at`, `from` and `back(edited)`. */
export function flat(photo: Picture, place: unknown, work: FlatWork, how?: FlatHow): Promise<Picture>;
export function flat(photo: Picture, place: unknown, work?: FlatWork | FlatHow, how?: FlatHow): Promise<Picture | FlatOpened>;
export async function flat(photo: Picture, place: unknown, work?: FlatWork | FlatHow, how: FlatHow = {}): Promise<Picture | FlatOpened> {
  if (typeof work !== 'function' && work !== null && (work === undefined || (typeof work === 'object' && Object.keys(work).every((name) => name === 'keep' || name === 'light')))) return openFlat(photo, place, work ?? how);
  const odd = Object.keys(how).find((name) => name !== 'keep' && name !== 'light');
  if (odd) throw new Error(`${CALL} takes {keep, light} at the end, not ${odd}.`);
  if (typeof work !== 'function') throw new Error(`${CALL}: the third is a function that gets the place lying flat and gives it back, edited.`);
  const opened = openFlat(photo, place, how), made = await work(opened.picture, opened.at);
  if (typeof made !== 'object' || made === null || !('data' in made)) throw new Error(`${CALL}: the work must give the flat picture back, edited: write return in front of the last picture.`);
  return opened.back(made as Picture, how.keep);
}
