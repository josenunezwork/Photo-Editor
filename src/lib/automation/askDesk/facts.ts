/**
 * Free facts beside what was asked for: one line each, measured, and only when there is something to say. They force nothing, they say
 * where to look and with what to go on. Each can be switched off by itself.
 */
import { toldPlace, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { cut, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { changedIn, signsOf } from '@/lib/automation/askLook/signs';
import { wrongIn } from '@/lib/automation/askRoad/wrongIn';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface Facts { /** With a look at a place: its colors, how soft its edge is, its grain. */ readonly place: boolean; /** After a program: where a rim misses the edge of the photo, and signs of a bad place. */ readonly rim: boolean; /** After a program: small changes far from the place that was worked on. */ readonly outside: boolean; /** The same place, looked at again after the same command: another way. */ readonly twice: boolean }
export const ALL_FACTS: Facts = { place: true, rim: true, outside: true, twice: true };

const middle = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1] ?? 0;
const hex = (color: readonly number[]): string => `#${color.map((one) => Math.round(one).toString(16).padStart(2, '0')).join('')}`;
const apart = (a: readonly number[], b: readonly number[]): number => Math.hypot(...a.map((one, c) => one - b[c]!));

/** A place is told of when it is no larger than this; less than FLAT apart, its two sides are one. */
const PLACE = 900, SEEN = 240, FLAT = 24, LEAST_SIDE = 0.04;
/** The two colors that meet in a place, how many pixels the step between them takes, and the grain of its even parts. */
export function placeFacts(from: Pixels, box: Box): string {
  if (Math.max(box.right - box.left, box.bottom - box.top) > PLACE) return '';
  const part = cut(from, box), { data, height, width } = part, all = width * height, step = Math.max(1, Math.floor(Math.sqrt(all) / SEEN));
  if (width < 12 || height < 12) return '';
  const at = (p: number): [number, number, number] => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!], points: number[] = [];
  for (let y = 1; y < height - 1; y += step) for (let x = 1; x < width - 1; x += step) if (data[(y * width + x) * 4 + 3]! > 250) points.push(y * width + x);
  if (points.length < 100) return '';
  // Two middles, from the darkest and the lightest color: a line of lettering or a scratch is a hundredth of a place.
  const light = (p: number): number => data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11, sorted = [...points].sort((a, b) => light(a) - light(b));
  let one = at(sorted[Math.floor(sorted.length * 0.005)]!), other = at(sorted[Math.floor(sorted.length * 0.995)]!), sides: [number[], number[]] = [[], []];
  for (let turn = 0; turn < 6; turn += 1) {
    sides = [[], []];
    for (const p of points) sides[apart(at(p), one) <= apart(at(p), other) ? 0 : 1].push(p);
    if (!sides[0].length || !sides[1].length) break;
    [one, other] = sides.map((side) => [0, 1, 2].map((c) => middle(side.map((p) => data[p * 4 + c]!)))) as [[number, number, number], [number, number, number]];
  }
  // Grain: what a pixel differs from the middle of its neighbors, where nothing else goes on.
  const grain = middle(points.map((p) => Math.abs(light(p) - (light(p - 1) + light(p + 1) + light(p - width) + light(p + width)) / 4))), far = apart(one, other), grains = `grain ${grain.toFixed(1)} of 255`;
  const isFirst = sides[0].length > sides[1].length, less = Math.min(sides[0].length, sides[1].length) / points.length;
  if (far < FLAT) return `Measured there: ${hex(isFirst ? one : other)}, nearly even, ${grains}.`;
  if (less < LEAST_SIDE) return `Measured there: ${hex(isFirst ? one : other)}, with ${hex(isFirst ? other : one)} in ${Math.max(1, Math.round(less * 100)).toString()} % of it; ${grains}.`;
  const axis = one.map((value, c) => (other[c]! - value) / far), along = (p: number): number => at(p).reduce((sum, value, c) => sum + (value - one[c]!) * axis[c]!, 0) / far, widths: number[] = [];
  // Across every edge between the two, along rows and columns: from a tenth to nine tenths of the way, the shorter of both directions.
  const across = (p: number, by: number, room: number): number => { let from = 0, to = 0; const up = along(p + by) > along(p - by) ? by : -by; while (from < room && along(p - up * from) > 0.1) from += 1; while (to < room && along(p + up * to) < 0.9) to += 1; return from >= room || to >= room ? Infinity : from + to; };
  for (const p of points) { const here = along(p); if (here < 0.4 || here > 0.6) continue; const x = p % width, y = Math.floor(p / width), wide = Math.min(across(p, 1, Math.min(x, width - 1 - x, 24)), across(p, width, Math.min(y, height - 1 - y, 24))); if (wide < Infinity) widths.push(wide); }
  if (widths.length <= 4) return `Measured there: from ${hex(one)} to ${hex(other)}, with no edge between them; ${grains}.`;
  return `Measured there: ${hex(one)} meets ${hex(other)}, the edge between them is about ${middle(widths).toString()} px soft; ${grains}.`;
}

/** The given photo a thing was taken from as it lies there: most of its solid pixels are the photo's own. */
const SAME = 14;
export function isFrom(photo: Pixels, { box, pixels }: { readonly box: Box; readonly pixels: Pixels }): boolean {
  if (box.left < 0 || box.top < 0 || box.right > photo.width || box.bottom > photo.height) return false;
  let seen = 0, same = 0;
  const step = Math.max(1, Math.floor(pixels.width * pixels.height / 4000));
  for (let p = 0; p < pixels.width * pixels.height; p += step) {
    if (pixels.data[p * 4 + 3]! < 250) continue;
    const q = ((Math.floor(p / pixels.width) + box.top) * photo.width + p % pixels.width + box.left) * 4;
    seen += 1;
    if ([0, 1, 2].every((c) => Math.abs(pixels.data[p * 4 + c]! - photo.data[q + c]!) <= SAME)) same += 1;
  }
  return seen > 50 && same > seen * 0.8;
}
/** A place is told of once: named again after every step, a rim that is right was drawn anew six times. */
export class Told {
  private readonly places: { readonly what: string; readonly box: Box }[] = [];
  isNew(what: string, box: Box): boolean {
    if (this.places.some((one) => one.what === what && overlap(one.box, box) > 0.4)) return false;
    this.places.push({ what, box });
    return true;
  }
}
export function rimFacts(name: string, photo: Pixels, thing: { readonly box: Box; readonly pixels: Pixels }, told = new Told(), counted: CountedAs = 'own'): string {
  const wrong = wrongIn(photo, thing, null).filter(({ what }) => what !== 'hole').slice(0, 3).filter((one) => told.isNew(one.what, one));
  return wrong.length ? `Measured on the rim of ${name}, look there: ${wrong.map((one) => `${one.say} ${toldPlace(one, photo, counted)}`).join('; ')}.` : '';
}
/** Signs of a bad place in a result, two at the most; measured on a smaller copy. A rest of the old color is left out: it was no fault in 7 of 7 finished pictures. */
const COPY = 1400;
export function signFacts(name: string, before: Pixels | null, after: Pixels, told = new Told(), counted: CountedAs = 'own'): string {
  const small = scaled(after, COPY), by = after.width / small.width, signs = signsOf(before && scaled(before, COPY), small).filter(({ kind }) => kind !== 'rest').slice(0, 2).filter(({ box, kind }) => told.isNew(kind, { left: box.left * by, top: box.top * by, right: box.right * by, bottom: box.bottom * by }));
  return signs.length ? `Measured in ${name}, look there: ${signs.map(({ box, words }) => `${words.replace(/[.\s]+$/u, '')} ${toldPlace({ left: box.left * by, top: box.top * by, right: box.right * by, bottom: box.bottom * by }, after, counted)}`).join('; ')}.` : '';
}

/** Of what changed: less than this in one far piece is a slip, not the work; so far off, of the longer side; and pieces so near each other are one. */
const SLIP = 0.05, OFF = 0.08, CELL = 12;
export function outsideFacts(name: string, of: string, before: Pixels, after: Pixels, counted: CountedAs = 'own'): string {
  if (before.width !== after.width || before.height !== after.height) return '';
  const now = scaled(after, COPY), was = scaled(before, COPY), by = after.width / now.width, changed = changedIn(was, now), wide = Math.ceil(now.width / CELL), high = Math.ceil(now.height / CELL), cells = new Uint8Array(wide * high), count = new Uint32Array(wide * high);
  changed.forEach((one, p) => { if (one) count[Math.floor(Math.floor(p / now.width) / CELL) * wide + Math.floor(p % now.width / CELL)]! += 1; });
  count.forEach((many, cell) => { if (many >= 6) cells[cell] = 1; });
  const { components, labels } = labelComponents(cells, wide, high, 8), weight = new Map<number, number>();
  labels.forEach((id, cell) => { if (cells[cell]) weight.set(id, (weight.get(id) ?? 0) + count[cell]!); });
  const pieces = components.map(({ box: { height, width, x, y }, id }) => ({ weight: weight.get(id) ?? 0, box: { left: x * CELL * by, top: y * CELL * by, right: (x + width) * CELL * by, bottom: (y + height) * CELL * by } })).sort((a, b) => b.weight - a.weight), all = pieces.reduce((sum, one) => sum + one.weight, 0), main = pieces.filter((one) => one.weight >= all * SLIP);
  const least = Math.max(after.width, after.height) * OFF, gap = (a: Box, b: Box): number => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
  const slips = pieces.filter((one) => one.weight < all * SLIP && main.every(({ box }) => gap(one.box, box) > least));
  return main.length && slips.length && slips.length < 12 ? `Beside the place that was worked on, ${name} differs from ${of} in ${slips.length === 1 ? 'a small place' : `${slips.length.toString()} small places`} far from it: ${slips.slice(0, 3).map(({ box }) => toldPlace(box, after, counted)).join(', ')}. Was that meant?` : '';
}

/** What was looked at, and with which commands it was made. */
interface Sight { readonly of: string; readonly box: Box; readonly program: number }
const COMMANDS = /\b(cutOut|clear|traced|recolor|newGround|maskOf)\s*\(/gu;
const OTHER: Readonly<Record<string, string>> = {
  cutOut: '`find` with a box around it, or a spot on it and its color',
  traced: 'let the finder see it large: cut that part out, enlarge it three times, take `cutOut` or `maskOf` there, and lay the mask back',
  maskOf: '`find` with a box around it, or a spot on it and its color, then `.rim(4)`',
  clear: 'make the surface from the ring round the place: an even run of its light from side to side, with the grain of the ground on it',
  recolor: 'make a better mask of the part first, from points along its rim, and begin from the photo again',
  newGround: 'lay the cut-out on a ground of your own, and take its shadow from the photo',
};
/** `result2` and `result3` are tries of one picture; `result-mug` and `result-cup` are two. */
const lineage = (name: string): string => name.replace(/[-_ ]?\d+$/u, '').toLowerCase();
const overlap = (a: Box, b: Box): number => { const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left), high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top), size = (one: Box): number => (one.right - one.left) * (one.bottom - one.top); return wide <= 0 || high <= 0 ? 0 : wide * high / Math.max(1, Math.min(size(a), size(b))); };
export class Ways {
  private readonly sights: Sight[] = [];
  private readonly said = new Set<string>();
  /** A look at a place of something that was made: a line when it is the third, and the same command made it each time in between. */
  again(of: string, box: Box, programs: readonly string[]): string {
    const now = programs.length, before = [...new Set(this.sights.filter((one) => one.program < now && lineage(one.of) === lineage(of) && overlap(one.box, box) > 0.6).map(({ program }) => program))];
    this.sights.push({ of, box, program: now });
    if (before.length < 2) return '';
    const since = programs.slice(before.at(-2), now).map((text) => new Set([...text.matchAll(COMMANDS)].map(([, name]) => name!))), same = [...since[0]!].find((name) => !this.said.has(name) && since.every((one) => one.has(name)));
    if (since.length < 2 || same === undefined) return '';
    this.said.add(same);
    return `You look at this place for the third time, and \`${same}\` made it each time. Is nothing wrong there at 100 %, beside the photo, then it is good: leave it, and hand in. Is a fault plain to see, mend that spot in another way and leave the rest as it is: ${OTHER[same]!}.`;
  }
}
