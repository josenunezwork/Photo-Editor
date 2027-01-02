/**
 * Takes things off a ground that is not even, with the app's own fill: each thing goes with its shadow, and what lies around
 * it goes on there (lib/fill). It draws nothing new, so a place that only a picture of something new could fill is refused.
 */
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { lightShadow, takeShadow } from '@/lib/fill/widerHole';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { countNoun } from '@/lib/shell/copyFormat';
import { scaled, scaledAgain } from '@/lib/automation/askChain/picture';
import { boxOfValue, stepsToValue } from '@/lib/pixelOps/stepsToValue';
import { lightRound } from '@/lib/automation/programBox/kit/lightBack';
import type { Pixels } from '@/lib/automation/askChain/types';

import { acrossEdge, type Across } from './acrossEdge';
import { alongGrain } from './alongGrain';
import { brokenOff } from './brokenOff';
import { carryLight } from './carriedLight';
import { keptThings, ownIn, restIn, thingsIn, wholeMark } from './clearMark';
import type { ClearAway, Thing, Tooled, ToolPorts } from './contract';
import { evenHole } from './evenGround';
import { boxOf, isGuess, judged, wipedLine, type FillFault, type Judged } from './fillFaults';
import { grainBack } from './grainBack';
import { broughtBack, isSoftAt } from './softGround';
import { softSeam } from './softSeam';
import { strangenessOf } from './strange';
import { goingIn, thingIn, tracedMark, type Traced } from './tracedMark';

/** The fill looks at so much around a hole, in shares of its length, and never at more pixels each way. */
const AROUND = 0.8, MOST_AROUND = 768, LEAST_AROUND = 64;
/** Past this share of the photo there is too little left to go on from. */
const MOST = 0.4;
/** What goes is marked on a copy of so many pixels at its long side; only the fill needs the whole photo. */
const PLAN = 1400;
/** Below this, of 255, nothing is to be seen. */
const CLEAR = 8;
/** A shadow begins at the foot; where that leaves one on a wall behind the thing, beside any part of it. */
const ANYWHERE = 0;
/** The shadow at the foot goes with the thing; or one anywhere beside it gets its light back first, for a wall has edges that no filling draws as well. */
type Way = 'foot' | 'lit';
/** `isLit`: soft shadows get their light back; `isApart`: each ground is worked on by itself; `isPlain`: neither, and light, stripes and grain stay as the fill leaves them; `isExact`: what is marked goes, and nothing beside it. */
interface How { readonly isLit: boolean; readonly isApart: boolean; readonly isPlain?: true; readonly isExact?: true }
/** The edge of a shade on one ground may look like the border of two: where nothing sound comes of each by itself, they are one. */
const HOWS: readonly How[] = [{ isLit: true, isApart: true }, { isLit: true, isApart: false }, { isLit: false, isApart: true }], PLAIN: readonly How[] = [{ isLit: false, isApart: false, isPlain: true }];
const NO_WAY = '`imagine` is the way here, about 6 cents.';
/** So much of the thing seen in a box is of one piece with what runs out over the rim of the box, and nothing says where the one ends. */
const TIED = 0.2, ONE_PIECE = `it is of one piece with a thing that runs out of the box: clear what \`cutOut\` gives of it. For what it hides ${NO_WAY}`;
/** Where what lay behind it could only be guessed: for the program and for the person. */
const DOUBT = 'What was behind it is only guessed.';
/** Thin things go on any ground, and nothing is drawn for it. */
const THIN = 'Small marks go here: `clear(photo, maskOf(photo, thatPlace).letters())`; for anything larger';

/** A step of light at the edge of a filling runs out over so much of the photo's long side. */
const SEAM = 0.006;

/** So much of the ground beside a thing goes with it where it had to get its light back. */
const RIM = 0.003;
/** Ground that varies by more than this, as steps of a logarithm, may hide a shadow; then a rim goes along that is so wide, in shares of how thick the thing is. */
const HIDES = 0.02, FOOT = 0.12;
/** And at least so many pixels. */
const EDGE = 2;

/** Two fillings with hard edges that near in number are told apart by how strange they look. */
const ROUGHER = 0.05;

/** So many boxes are looked into one by one; where there are more, they go as they were drawn. */
const MOST_SEEN = 4;
/** So many times it is looked for pieces that were left out. */
const ROUNDS = 2;
/** A photo larger than the copy by this much is tried on the copy first. */
const LARGE = 1.2;
/** On soft ground a large photo is worked on in one of these shares of its size, and still in more than the copy has. */
const SMALLER = [1 / 3, 1 / 2] as const;

type Mark = Uint8Array;
/** `marks`: what goes, in the ways it can be read. `stays`: what is not touched; `barred`: that, but for the bare ground around it. */
interface Road { readonly marks: readonly Mark[]; readonly stays: Mark; readonly barred: Mark }
interface Drawn { readonly picture: Pixels; readonly view: Pixels; readonly place: Mark; readonly changed: Mark; readonly mark: Mark; readonly way: Way }
const inTurn = async <A, B>(all: readonly A[], work: (one: A) => Promise<B>): Promise<B[]> => { const out: B[] = []; for (const one of all) out.push(await work(one)); return out; };

/** All pixels inside of a place: a box, or an outline as x, y, x, y. */
function markPlace(mark: Mark, { height, width }: Pixels, place: readonly number[]): void {
  const points = place.length === 4 ? [place[0]!, place[1]!, place[2]!, place[1]!, place[2]!, place[3]!, place[0]!, place[3]!] : place, count = points.length / 2;
  for (let y = 0; y < height; y += 1) {
    const at: number[] = [];
    for (let i = 0; i < count; i += 1) { const j = (i + 1) % count, ay = points[i * 2 + 1]!, by = points[j * 2 + 1]!; if ((ay > y + 0.5) !== (by > y + 0.5)) at.push(points[i * 2]! + (y + 0.5 - ay) / (by - ay) * (points[j * 2]! - points[i * 2]!)); }
    at.sort((a, b) => a - b);
    for (let n = 0; n + 1 < at.length; n += 2) mark.fill(1, y * width + Math.max(0, Math.min(width, Math.round(at[n]!))), y * width + Math.max(0, Math.min(width, Math.round(at[n + 1]!))));
  }
}
/** `by`: the size of the marks, in shares of the photo's. */
function markThing(mark: Mark, { height, width }: Pixels, { box: { left, top }, pixels }: Thing, by: number): void {
  for (let y = 0; y < pixels.height; y += 1) { const v = Math.floor((y + top + 0.5) * by); if (v >= 0 && v < height) for (let x = 0; x < pixels.width; x += 1) { const u = Math.floor((x + left + 0.5) * by); if (u >= 0 && u < width && pixels.data[(y * pixels.width + x) * 4 + 3]! > 8) mark[v * width + u] = 1; } }
}
/** The pieces of a mark that lie apart from each other: what is nearly joined is one, for it has no ground of its own in between. */
function holesIn(mark: Mark, width: number, height: number): { readonly components: { readonly id: number; readonly pixels: number; readonly box: Area }[]; readonly labels: Int32Array } {
  const by = Math.max(4, Math.round(Math.max(width, height) / 160)), wide = Math.ceil(width / by), high = Math.ceil(height / by), cells = new Uint8Array(wide * high), labels = new Int32Array(mark.length);
  for (let y = 0, p = 0; y < height; y += 1) for (let at = Math.floor(y / by) * wide, end = (y + 1) * width; p < end; at += 1) for (const last = Math.min(end, p + by); p < last; p += 1) if (mark[p]) cells[at] = 1;
  const found = labelComponents(cells, wide, high), count = new Uint32Array(found.components.length + 1);
  for (let y = 0, p = 0; y < height; y += 1) for (let at = Math.floor(y / by) * wide, end = (y + 1) * width; p < end; at += 1) { const label = found.labels[at]!, last = Math.min(end, p + by); if (!label) { p = last; continue; } for (; p < last; p += 1) if (mark[p]) { labels[p] = label; count[label]! += 1; } }
  return { labels, components: found.components.map(({ box, id }) => ({ id, pixels: count[id]!, box: { x: box.x * by, y: box.y * by, width: Math.min(width - box.x * by, box.width * by), height: Math.min(height - box.y * by, box.height * by) } })) };
}

type Area = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
interface Part { readonly left: number; readonly top: number; readonly image: Pixels; readonly roles: Uint8Array<ArrayBuffer> }
/** One hole with the ground around it, in the size of `photo`; the marks lie on a smaller copy, `by` times as large. The other holes are none of its ground: their things still stand there. */
function partOf({ data, height, width }: Pixels, labels: Int32Array, stays: Mark, id: number, area: Area, by: number, across: number): Part {
  const x = Math.floor(area.x / by), y = Math.floor(area.y / by), long = Math.ceil(area.width / by), tall = Math.ceil(area.height / by), down = labels.length / across;
  const more = Math.min(MOST_AROUND, Math.max(LEAST_AROUND, Math.round(AROUND * Math.max(long, tall)))), left = Math.max(0, x - more), top = Math.max(0, y - more), wide = Math.min(width, x + long + more) - left, high = Math.min(height, y + tall + more) - top;
  const part = new Uint8ClampedArray(wide * high * 4), roles = new Uint8Array(wide * high), columns = new Int32Array(wide), line = new Uint8Array(wide);
  for (let n = 0; n < wide; n += 1) columns[n] = Math.min(across - 1, Math.floor((n + left + 0.5) * by));
  for (let row = 0, last = -1; row < high; row += 1) {
    const from = ((row + top) * width + left) * 4, first = Math.min(down - 1, Math.floor((row + top + 0.5) * by)) * across, to = row * wide;
    part.set(data.subarray(from, from + wide * 4), to * 4);
    // Many rows of a large photo lie on one row of the marks.
    if (first !== last) { for (let n = 0; n < wide; n += 1) { const at = first + columns[n]!, label = labels[at]!; line[n] = label === id ? FILL_HOLE : label !== 0 || stays[at] ? FILL_IGNORED : FILL_KNOWN; } last = first; }
    roles.set(line, to);
    for (let q = to, alpha = from + 3; q < to + wide; q += 1, alpha += 4) if (data[alpha]! < CLEAR && roles[q] === FILL_KNOWN) roles[q] = FILL_IGNORED;
  }
  return { left, top, image: { width: wide, height: high, data: part }, roles };
}

/** What does not have to be done twice while ways are tried on one copy: one place after its light was given back, by its mark; and all that was filled so far. */
interface Tried { readonly lit: Map<Mark, { readonly data: Uint8ClampedArray<ArrayBuffer>; readonly roles: Uint8Array<ArrayBuffer>; readonly isMissing: boolean; /** The grounds where a rim goes along. */ readonly wide: ReadonlySet<number> }>; readonly made: { readonly data: Uint8ClampedArray; readonly roles: Uint8Array }[] }
/** The photo with the marked places filled, the smallest first: the ground beside the largest is whole by then. Null where there is too little ground, `same` where that was tried already. */
export async function filledIn(photo: Pixels, small: Pixels, mark: Mark, stays: Mark, { isApart, isExact, isLit, isPlain, way }: How & { readonly way: Way }, fill: NonNullable<ToolPorts['fill']>, signal: AbortSignal, held: Mark, tried: Tried | null = null): Promise<{ readonly picture: Pixels; /** What was filled, on the small copy: ground that only got its light back is the photo's own. */ readonly filled: Mark; /** Whether more than one ground was seen. */ readonly isParted: boolean } | 'same' | null> {
  const laid = mark.slice(), { components, labels } = holesIn(mark, small.width, small.height), now: Pixels = { ...photo, data: photo.data.slice() }, by = small.width / photo.width;
  let isParted = false;
  for (const { box, id } of [...components].sort((a, b) => a.pixels - b.pixels)) {
    signal.throwIfAborted();
    const part = partOf(now, labels, stays, id, box, by, small.width), { image, left, top } = part, had = components.length === 1 ? tried?.lit.get(mark) : undefined;
    const { roles } = part, imgW = image.width, imgH = image.height, smW = small.width, smH = small.height;
    const columns = new Int32Array(imgW), rows = new Int32Array(imgH);
    for (let n = 0; n < imgW; n += 1) columns[n] = Math.min(smW - 1, Math.floor((n + left + 0.5) * by));
    for (let row = 0; row < imgH; row += 1) rows[row] = Math.min(smH - 1, Math.floor((row + top + 0.5) * by)) * smW;
    const before = isApart ? (await fill.steps?.grounds(image, roles, null, signal))?.own ?? null : null;
    isParted ||= before !== null;
    const wide = new Set(had?.wide);
    let isGiven = had?.isMissing ?? false;
    // Ground that was named as staying is ground to go on from, and no rim goes along there.
    const isHeld = (p: number): boolean => { const y = (p / imgW) | 0; return held[rows[y]! + columns[p - y * imgW]!] === 1; };
    if (had) { image.data.set(had.data); roles.set(had.roles); } else {
      each(roles, before, (roles, ground) => {
        // The soft shadow round it gets its light back; what is left of a hard one goes with the thing.
        const told = isLit ? lightRound(image, roles) : null;
        // Where veins, folds or a rough ground hide it, its darkest part goes with the thing.
        if (told && !told.missing && told.varies > HIDES) { wide.add(ground); widen(roles, image, Math.round(told.thick * FOOT), isHeld); }
        // Where nothing at all can be told of the light, the thing goes as it was marked.
        if (!told) wide.add(ground);
        // Right beside the thing its shadow is so dark, and mixed with its rim, that this ground is no use.
        if (told?.missing) { isGiven = true; wide.add(ground); widen(roles, image, Math.max(2, Math.round(RIM * Math.max(photo.width, photo.height))), isHeld); }
      });
      if (components.length === 1) tried?.lit.set(mark, { data: new Uint8ClampedArray(image.data), roles: roles.slice(), isMissing: isGiven, wide });
    }
    if (!isExact) each(roles, before, (roles) => { if (way === 'lit') lightShadow(image, roles, ANYWHERE); takeShadow(image, roles); });
    if (tried && components.length === 1) {
      if (tried.made.some((one) => isAlike(one.roles, roles) && isAlike(one.data, image.data))) return 'same';
      tried.made.push({ data: image.data.slice(), roles: roles.slice() });
    }
    // The outermost pixels of the thing are mixed with the ground: left standing, they show as a thin line.
    const seen = roles.slice();
    if (!isExact) each(roles, before, (roles, ground) => { if (!wide.has(ground)) widen(roles, image, Math.max(EDGE, Math.round(RIM * Math.max(photo.width, photo.height))), isHeld); });
    // Now that the light is right the lines are drawn, and then each ground goes on from its own side.
    const apart = before && await fill.steps?.grounds(image, seen, roles, signal), work: Pixels = apart?.data ? { ...image, data: apart.data } : image, state = apart?.state ?? roles.slice(), soft = Math.max(3, Math.round(SEAM * Math.max(photo.width, photo.height)));
    for (const ground of apart ? [...groundsIn(state, apart.own), 0] : [0]) {
      let own: Uint8Array<ArrayBuffer>, hasHole = false;
      if (ground && apart) {
        const len = state.length, apOwn = apart.own;
        own = new Uint8Array(len);
        for (let p = 0; p < len; p += 1) {
          if (apOwn[p] === ground) { const r = state[p]!; own[p] = r; if (r === FILL_HOLE) hasHole = true; }
          else own[p] = FILL_IGNORED;
        }
      } else { own = state; hasHole = state.includes(FILL_HOLE); }
      if (!hasHole) continue;
      const even = evenHole(work, own), light = even && (await fill.steps?.smooth(work, even, signal) ?? null), filled = light ?? await fill(work, own.slice(), signal), hole = even && light ? even : own;
      signal.throwIfAborted();
      // What one ground alone cannot fill has all the others around it at the end.
      if (!filled) { if (ground) continue; return null; }
      if (!light && !isPlain) {
        carryLight(work, filled, hole);
        const grainHole = new Uint8Array(hole.length);
        for (let p = 0; p < hole.length; p += 1) { const role = hole[p]!; grainHole[p] = role === FILL_KNOWN && roles[p] === FILL_HOLE ? FILL_IGNORED : role; }
        alongGrain(work, filled, grainHole);
        grainBack(work, filled, hole);
      }
      const seamless = softSeam(work, filled, hole, soft), wd = work.data;
      for (let p = 0; p < hole.length; p += 1) if (hole[p] === FILL_HOLE && (!isExact || seen[p] === FILL_HOLE)) {
        roles[p] = FILL_HOLE; state[p] = FILL_KNOWN;
        const at = p * 4;
        wd[at] = seamless[at]!; wd[at + 1] = seamless[at + 1]!; wd[at + 2] = seamless[at + 2]!;
      }
    }
    const isLighter = way === 'lit' || isGiven, nowData = now.data, workData = work.data, imgData = image.data;
    for (let row = 0, p = 0; row < imgH; row += 1) {
      const line = rows[row]!;
      for (let n = 0, to = ((row + top) * photo.width + left) * 4; n < imgW; n += 1, p += 1, to += 4) {
        const role = roles[p], isHole = role === FILL_HOLE;
        if (!isHole && !(isLighter && role === FILL_KNOWN)) continue;
        const from = isHole ? workData : imgData, p4 = p * 4;
        if (isHole) laid[line + columns[n]!] = 1;
        nowData[to] = from[p4]!; nowData[to + 1] = from[p4 + 1]!; nowData[to + 2] = from[p4 + 2]!;
      }
    }
    for (let at = 0; at < labels.length; at += 1) if (labels[at] === id) labels[at] = 0;
  }
  return { picture: now, filled: laid, isParted };
}
/** The numbers of the grounds that have a part in the hole. */
const groundsIn = (roles: Uint8Array, own: Uint8Array): number[] => {
  const seen = new Uint8Array(256), out: number[] = [];
  for (let p = 0; p < roles.length; p += 1) {
    if (roles[p] !== FILL_HOLE) continue;
    const g = own[p]!;
    if (g && !seen[g]) { seen[g] = 1; out.push(g); }
  }
  return out;
};
/** Does the same for each ground by itself, as if the others were not there, and `roles` takes over what it changed. */
function each(roles: Uint8Array<ArrayBuffer>, own: Uint8Array | null, work: (roles: Uint8Array<ArrayBuffer>, ground: number) => void): void {
  if (!own) { work(roles, 0); return; }
  const len = roles.length;
  for (const ground of groundsIn(roles, own)) {
    const part = new Uint8Array(len);
    for (let p = 0; p < len; p += 1) part[p] = own[p] === ground ? roles[p]! : FILL_IGNORED;
    work(part, ground);
    for (let p = 0; p < len; p += 1) if (own[p] === ground) roles[p] = part[p]!;
  }
}
/** The hole, wider by so many pixels all around. */
function widen(roles: Uint8Array, { height, width }: Pixels, by: number, isHeld: (p: number) => boolean): void {
  const box = boxOfValue(roles, FILL_HOLE, width);
  if (!box) return;
  const far = stepsToValue(roles, FILL_HOLE, width, height, by + 1);
  for (let y = Math.max(0, box[1] - by); y < Math.min(height, box[3] + by); y += 1) for (let p = y * width + Math.max(0, box[0] - by), end = y * width + Math.min(width, box[2] + by); p < end; p += 1) if (roles[p] === FILL_KNOWN && far[p]! <= by && !isHeld(p)) roles[p] = FILL_HOLE;
}
/** Whether a shadow lies beside the upper part of the thing, too. */
function hasMoreShade(small: Pixels, mark: Mark, stays: Mark): boolean {
  const { components, labels } = holesIn(mark, small.width, small.height);
  return components.some(({ box, id }) => { const { image, roles } = partOf(small, labels, stays, id, box, 1, small.width), low = roles.slice(); takeShadow(image, low); takeShadow(image, roles, ANYWHERE); return roles.some((role, p) => role !== low[p]); });
}
const isAlike = (one: ArrayLike<number>, other: ArrayLike<number>): boolean => { if (one.length !== other.length) return false; for (let at = 0; at < one.length; at += 1) if (one[at] !== other[at]) return false; return true; };
/** What is marked, and what else any of them changed: a shadow. */
const changedBy = ({ data }: Pixels, made: readonly Pixels[], marked: Mark): Mark => {
  const out = Uint8Array.from(marked);
  for (const { data: now } of made) for (let p = 0, at = 0; p < out.length; p += 1, at += 4) if (!out[p] && (Math.abs(now[at]! - data[at]!) > 1 || Math.abs(now[at + 1]! - data[at + 1]!) > 1 || Math.abs(now[at + 2]! - data[at + 2]!) > 1)) out[p] = 1;
  return out;
};
const join = (size: number, ...marks: readonly Mark[]): Mark => { const out = new Uint8Array(size); for (const mark of marks) for (let p = 0; p < size; p += 1) if (mark[p]) out[p] = 1; return out; };

/** Of a piece that the finder sees in a box round what stays, so much lies in what goes: then it goes, too. */
const GOES = 0.7;
/** A box round a thing that stays holds ground as well, and ground that stays is left as patches in the filling. So of the box only the thing stays; null where the finder sees none. */
async function inBox(small: Pixels, box: Mark, asked: Mark, look: (box: Mark) => Promise<Traced | null>): Promise<Mark | null> {
  if (!box.some((is, p) => is && asked[p])) return null;
  const seen = await look(box);
  if (!seen) return null;
  const { components, labels } = labelComponents(seen.thing, small.width, small.height), into = new Uint32Array(components.length + 1);
  seen.thing.forEach((is, p) => { if (is && asked[p]) into[labels[p]!]! += 1; });
  const stay = new Set(components.filter(({ id, pixels }) => into[id]! < GOES * pixels).map(({ id }) => id));
  return stay.size ? seen.thing.map((is, p) => Number(is && stay.has(labels[p]!))) : null;
}

export const SAYS: Readonly<Record<FillFault['what'], string>> = { edge: 'a straight edge breaks', patch: 'a patch shows that fits nothing beside it', thing: 'it takes something along of what stays' };
/** Where a fault lies, as a person would point at it. */
const whereIn = ({ height, width }: Pixels, { at: [left, top, right, bottom] }: FillFault): string => { const third = (one: number, names: readonly string[]): string => names[Math.min(2, Math.floor(one * 3))]!, down = third((top + bottom) / 2 / height, ['at the top', '', 'at the bottom']), across = third((left + right) / 2 / width, ['on the left', '', 'on the right']); return [down, across].filter(Boolean).join(' ') || 'in the middle'; };

/** A box that was given by its four corners is a box: what it was drawn around is looked for in it, too. */
function boxed(place: readonly number[]): readonly number[] {
  const xs = place.filter((_, n) => n % 2 === 0), ys = place.filter((_, n) => n % 2 === 1), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return place.length === 8 && new Set(xs).size === 2 && new Set(ys).size === 2 && xs.every((x, n) => (x === xs[(n + 1) % 4]) !== (ys[n] === ys[(n + 1) % 4])) ? box : place;
}

export const isOnePiece = (thing: Mark, neighbors: Mark): boolean => thing.reduce((sum, is, p) => sum + (is ? Number(neighbors[p] === 1) - TIED : 0), 0) > 0;

export const clearAway: ClearAway = async ({ isShown, keep: named, photo, places: drawn, things }, { cutout, fill }, signal) => {
  const places = drawn.map(boxed), keep = named.map((one) => ('pixels' in one ? one : boxed(one)));
  const no = (say: string) => ({ ok: false, say: `clear: ${say}`, usd: 0 }) as const;
  if (!fill) return no(`the ground here is not even. ${THIN} ${NO_WAY}`);
  const small = scaled(photo, PLAN), by = small.width / photo.width, size = small.width * small.height, empty = (): Mark => new Uint8Array(size), draw = (mark: Mark, place: readonly number[]): Mark => { markPlace(mark, small, place.map((one) => one * by)); return mark; };
  const lifted = empty(), cutKept = empty();
  // Clear ground is no ground to go on from, and nothing is painted there.
  for (let p = 0; p < size; p += 1) if (small.data[p * 4 + 3]! < 128) cutKept[p] = 1;
  // Boxes that lie over each other are one place: what of the one reaches into the other goes, too, and is no neighbor.
  const boxes = places.filter((place) => place.length === 4), joined: (readonly number[])[][] = [];
  for (const box of boxes) { const touching = joined.filter((group) => group.some((other) => box[0]! < other[2]! && other[0]! < box[2]! && box[1]! < other[3]! && other[1]! < box[3]!)); for (const group of touching) joined.splice(joined.indexOf(group), 1); joined.push([box, ...touching.flat()]); }
  for (const one of things) markThing(lifted, small, one, by);
  // A box holds ground, too, and the corner of a neighbor: what it was drawn around goes, as exact as the finder sees it.
  const inBoxes: { readonly mark: Mark; readonly over: Across | null; readonly seen: Traced | null; readonly isSure: boolean }[] = [], drawnBy: { readonly mark: Mark; readonly seen: Traced | null }[] = [];
  for (const group of joined) { const marks = group.map((box) => draw(empty(), box)), seen = boxes.length <= MOST_SEEN ? await inTurn(marks, async (one) => { const seen = await thingIn(small, one, { cutout }, signal); return seen && { isSure: seen.isSure, beside: thingsIn(small, one, seen.beside), thing: join(size, seen.thing, restIn(small, one, seen.thing)) }; }) : [null]; const all = join(size, ...marks); inBoxes.push({ mark: all, over: acrossEdge(small, all), isSure: seen.every((one) => one?.isSure), seen: seen.every((one) => one !== null) ? { thing: join(size, ...seen.map(({ thing }) => thing)), beside: join(size, ...seen.map(({ beside }) => beside)) } : null }); }
  for (const place of places) if (place.length !== 4) {
    const mark = draw(empty(), place), seen = await goingIn(small, mark, { cutout }, signal); drawnBy.push({ mark, seen: seen && { thing: join(size, seen.thing, ownIn(small, mark)), beside: seen.beside } });
  }
  if (inBoxes.some(({ over, seen }) => over !== null && seen !== null && isOnePiece(seen.thing, over.neighbors))) return no(ONE_PIECE);
  const keepSeen = new Map<unknown, Promise<Traced | null>>(), seenIn = (of: unknown, box: Mark): Promise<Traced | null> => { const had = keepSeen.get(of) ?? tracedMark(small, box, { cutout }, signal); keepSeen.set(of, had); return had; };

  /** What goes and what stays; `isBox`: a box as it was drawn, whatever was seen in it. */
  const roadOf = async (isBox: boolean): Promise<Road> => {
    const exact = empty(), named = empty(), aside = empty(), kept = cutKept.slice(), beside = empty(), lines = [...drawnBy, ...(isBox ? [] : inBoxes.flatMap(({ seen }) => (seen ? [{ mark: seen.thing, seen }] : [])))];
    // A box round a thing has its own room; an outline and a cut-out may miss some of it.
    for (const { mark, over, seen } of inBoxes) {
      const isAsDrawn = isBox || !seen, neighbors = over && !isAsDrawn ? thingsIn(small, mark, over.neighbors) : over?.neighbors;
      for (let p = 0; p < size; p += 1) { if (isAsDrawn && (mark[p] || over?.ends[p])) exact[p] = 1; if (neighbors?.[p] && (isAsDrawn || !seen.thing[p])) aside[p] = 1; }
    }
    const asked = join(size, exact, lifted, ...lines.map(({ mark }) => mark));
    for (const one of keep) {
      if ('pixels' in one) { markThing(kept, small, one, by); continue; }
      const seen = one.length === 4 ? await inBox(small, draw(empty(), one), asked, (box) => seenIn(one, box)) : null;
      if (seen) seen.forEach((is, p) => { if (is) kept[p] = 1; }); else draw(named, one);
    }
    for (const { seen } of lines) seen?.beside.forEach((is, p) => { if (is && !asked[p]) beside[p] = 1; });
    // Drawn by eye or only seen, a neighbor's own colors say where it ends; what was cut out ends where it was cut.
    const { bare, stays: held } = keptThings(small, join(size, named, beside), asked), stays = join(size, kept, held, aside), barred = new Uint8Array(size);
    for (let p = 0; p < size; p += 1) if (stays[p] && (!bare[p] || kept[p] || aside[p])) barred[p] = 1;
    signal.throwIfAborted();
    const whole = (mark: Mark, isDrawn: boolean): Mark => (mark.includes(1) ? wholeMark(small, mark, stays, isDrawn) : mark), cuts = whole(lifted, false), seen = lines.flatMap((one) => (one.seen ? [one.seen.thing] : []));
    // As it was drawn, and as the free finder sees it: which of the two gives the better ground shows only when it is there.
    const free = (...of: readonly Mark[]): Mark => { const out = join(size, ...of); for (let p = 0; p < size; p += 1) if (stays[p]) out[p] = 0; return out; }, marks = [free(exact, cuts, whole(join(size, ...lines.map(({ mark }) => mark), ...seen), true)), ...(seen.length ? [free(exact, cuts, whole(join(size, ...seen), false), whole(join(size, ...lines.filter((one) => !one.seen).map(({ mark }) => mark)), true))] : [])];
    return { marks: marks.filter((mark, n) => !marks.slice(0, n).some((other) => isAlike(other, mark))), stays, barred };
  };
  // Ways are tried on the small copy, and only the best is made in the size of the photo.
  const isLarge = Math.max(photo.width, photo.height) > PLAN * LARGE, copy = isLarge ? small : photo;
  /** The size a place is worked on in: that of the photo, or a smaller one where its ground shows no more than that. */
  const sizeFor = (mark: Mark): Pixels => { const long = Math.max(photo.width, photo.height); for (const share of SMALLER) if (long * share > PLAN) { const edge = Math.round(long * share); if (isSoftAt(photo, edge, mark, small.width)) return scaled(photo, edge); } return photo; };
  let fault: FillFault | null = null;
  /** For who asks to see it: the filling with the least against it. */
  const least: (Judged & { readonly make: () => Promise<Drawn | null> })[] = [], hold = (one: typeof least[number]): void => { if (isShown) { least.push(one); least.sort((a, b) => a.faults.length - b.faults.length || a.rough - b.rough).length = 1; } };
  let isParted = false;
  const tryRoad = async ({ barred, marks, stays }: Road, how: How): Promise<Tooled<Pixels> | null> => {
    const drawn: Drawn[] = [], tried: Tried = { lit: new Map(), made: [] }, ways: (readonly [Mark, Way])[] = marks.map((mark) => [mark, 'foot']);
    if (hasMoreShade(small, marks.at(-1)!, barred)) ways.push(...marks.map((mark) => [mark, 'lit'] as const));
    const made = async (of: Pixels, mark: Mark, way: Way, isFirst: boolean): Promise<Drawn | null> => { const size = isLarge && of === photo && !how.isPlain ? sizeFor(mark) : of, one = await filledIn(size, small, mark, barred, { ...how, way }, fill, signal, stays, isFirst ? tried : null); if (!one || one === 'same') return null; isParted ||= one.isParted; const picture = size === of ? one.picture : broughtBack(photo, size, one.picture, one.filled, small.width), view = of === small ? picture : scaledAgain(picture, of, small, PLAN); return { picture, view, place: one.filled, changed: changedBy(small, [view], mark), mark, way }; };
    for (const [mark, way] of ways) { const one = await made(copy, mark, way, true); if (one && !drawn.some((other) => isAlike(other.view.data, one.view.data))) drawn.push(one); }
    if (!drawn.length) return null;
    const all = join(size, ...drawn.map(({ place }) => place)), says = judged(small, drawn, stays).map((one, n) => { const { changed, place, view } = drawn[n]!, wiped = one.faults.length ? null : wipedLine(small, view, place, changed); return wiped ? { ...one, faults: [wiped] } : one; }), sound = drawn.map((one, n) => ({ ...one, says: says[n]! })).filter(({ says: { faults } }) => !faults.length);
    if (!sound.length) {
      fault ??= says[0]!.faults[0]!;
      drawn.forEach((one, n) => hold({ ...says[n]!, make: () => (isLarge ? made(photo, one.mark, one.way, false) : Promise.resolve(one)) }));
      return null;
    }
    const strange = sound.length > 1 ? strangenessOf(sound.map(({ view }) => view), all) : [0], best = sound.reduce((least, { says }, n) => { const by = says.rough - sound[least]!.says.rough; return by < -ROUGHER || (by <= ROUGHER && (strange[n] ?? Infinity) < (strange[least] ?? Infinity)) ? n : least; }, 0);
    const order: Drawn[] = [sound[best]!, ...sound.filter((_, n) => n !== best)];
    // A piece of it that was left out breaks off at the rim now: with that gone, too, less breaks off, or it was none.
    for (let round = 0, cut = brokenOff(small, order[0]!.view, order[0]!.place, stays); round < ROUNDS && cut.pieces.includes(1); round += 1) {
      const more = await made(copy, join(size, order[0]!.mark, cut.pieces), order[0]!.way, false), left = more && brokenOff(small, more.view, more.place, stays);
      if (!more || !left || left.many >= cut.many || judged(small, [more], stays)[0]!.faults.length) break;
      order.unshift(more); cut = left;
    }
    for (const one of order) {
      const last = isLarge ? await made(photo, one.mark, one.way, false) : one, wrong = isLarge && last ? judged(small, [last], stays)[0]!.faults[0] : undefined;
      if (!last || wrong) { fault ??= wrong ?? null; if (wrong) hold({ faults: [wrong], rough: 0, make: () => Promise.resolve(last) }); continue; }
      const isGuessed = isGuess(last.view, last.place, stays);
      const [left, top, right, bottom] = boxOf(last.changed, small).map((side) => side / by) as [number, number, number, number], apart = holesIn(last.changed, small.width, small.height).components.map(({ box: { height, width, x, y } }) => ({ left: x / by, top: y / by, right: (x + width) / by, bottom: (y + height) / by }));
      return { ok: true, at: { left, top, right, bottom }, places: apart, made: last.picture, said: `clear: ${countNoun(holesIn(marks[0]!, small.width, small.height).components.length, 'place')} filled from the ground around${isGuessed ? `. NOT DONE: ${DOUBT}` : ''}`, usd: 0, ...(isGuessed ? { doubt: DOUBT } : {}) };
    }
    return null;
  };
  // First the things themselves; where nothing sound comes of it, the boxes as they were drawn. On folds and strong veins the light around may be better left as it is.
  // The finder is only heard before the box where it is sure of what stands in it; else the box goes as it was drawn. Its shadow lies past the box then, too:
  // it is left as it is, and nothing is made up around it, only where no light can be given back.
  const isSure = inBoxes.every(({ isSure }) => isSure);
  for (const isBox of !isSure || !inBoxes.length ? [true] : [false, true]) {
    const road = await roadOf(isBox), area = road.marks[0]!.reduce((sum, is) => sum + is, 0);
    if (!area) return no('this place is empty or lies outside of the photo.');
    if (area > MOST * size) { if (isBox) break; continue; }
    isParted = false;
    for (const how of isSure ? HOWS : [...HOWS, ...PLAIN]) { if (how.isLit && !how.isApart && !isParted) continue; const done = await tryRoad(road, how); if (done) return done; }
  }
  if (!fault) return no(`there is too little ground around it. ${NO_WAY}`);
  const [shown] = least, almost = await shown?.make(), wrong = shown?.faults[0] ?? fault as FillFault, [left, top, right, bottom] = wrong.at.map((side) => side / by) as [number, number, number, number];
  return { ...no(`filled from around it, ${SAYS[wrong.what]} ${whereIn(small, wrong)}, so it was not used. ${NO_WAY}`), ...(almost ? { almost: { made: almost.picture, why: SAYS[wrong.what], at: { left, top, right, bottom } } } : {}) };
};
