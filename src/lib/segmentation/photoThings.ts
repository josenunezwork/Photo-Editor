/**
 * Which things a photo shows, read from the object finder's answers at a grid of points. The finder names nothing and
 * ranks nothing: asked at a point it gives three outlines (the first is nearly always the whole thing), and most of a
 * photo's outlines are parts, patches of floor or wall, or noise. What tells a thing apart, measured on sample photos:
 *
 * - the points inside a whole thing agree on it, while a part's own points answer with the whole it belongs to;
 * - ground (road, wall, table top) runs along the photo's frame, and a patch of it looks like what lies around it;
 * - people and pets count double, and one too small for the grid is looked for where the bundled people model's map
 *   shows somebody (photoPeople.ts).
 *
 * Pure; runs in the finder's worker.
 */

/** The finder's answer plane, laid over the whole photo. */
export const THING_PLANE = 256;
const CELLS = THING_PLANE * THING_PLANE;
const WORDS = CELLS >>> 5;

/** The most things offered: a row somebody takes in at a glance. */
export const PHOTO_THINGS_MOST = 8;

/** The smallest share of the photo a thing may cover, and the largest unless it is a person. */
const SMALLEST = 0.0005;
const LARGEST = 0.55;
/** Running along more of the photo's frame than this, an outline is what things stand on or in front of. */
const GROUND_FRAME = 0.22;

/** One of the finder's outlines at one point, kept as bits. */
export interface ThingAnswer {
  readonly point: number;
  readonly candidate: number;
  /** The finder's own guess of how good the outline is. */
  readonly iou: number;
  /** How little the outline moves when the finder is asked to be a little more or less sure. */
  readonly steady: number;
  readonly bits: Uint32Array;
  /** Share of the photo. */
  readonly area: number;
  /** Share of the photo's frame the outline runs along. */
  readonly frame: number;
  /** How many of the photo's four sides it touches. */
  readonly sides: number;
}

/** What the people model saw, one byte per plane cell and look: how much of a person, and how much hair or skin. */
export interface PeopleMap {
  readonly looks: readonly { readonly person: Uint8Array; readonly living: Uint8Array }[];
}

/** The photo at the plane's size, three bytes a cell. */
export type PlaneColours = Uint8Array;

/** Points along the photo's longer side; 126 of them on a 3:2 photo take under a second and leave out little. */
const GRID = 14;

/** Where the finder is asked, in shares of the photo: an even grid, as many across as the photo's shape gives. */
export function thingGrid(width: number, height: number): { x: number; y: number }[] {
  const step = Math.max(width, height) / GRID;
  const across = Math.max(1, Math.round(width / step)), down = Math.max(1, Math.round(height / step));
  return Array.from({ length: across * down }, (_, i) => ({ x: ((i % across) + 0.5) / across, y: (Math.floor(i / across) + 0.5) / down }));
}

/** The plane cell under a point given in shares of the photo. */
export function thingCell(x: number, y: number): number {
  const at = (v: number) => Math.min(THING_PLANE - 1, Math.max(0, Math.floor(v * THING_PLANE)));
  return at(y) * THING_PLANE + at(x);
}

export const hasCell = (bits: Uint32Array, cell: number): boolean => ((bits[cell >>> 5]! >>> (cell & 31)) & 1) === 1;

/** A mark on a photo of `width` by `height` pixels (0 to 1 for each) as an outline of cells. */
export function outlineOfMask(mask: Float32Array, width: number, height: number): Uint32Array {
  const bits = new Uint32Array(WORDS);
  for (let cell = 0; cell < CELLS; cell++) {
    const x = Math.floor(((cell % THING_PLANE) + 0.5) * width / THING_PLANE), y = Math.floor((Math.floor(cell / THING_PLANE) + 0.5) * height / THING_PLANE);
    if (mask[y * width + x]! >= 0.5) bits[cell >>> 5]! |= 1 << (cell & 31);
  }
  return bits;
}

function bitCount(value: number): number {
  let v = value - ((value >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** How much of the photo two outlines share. */
function shared(a: Uint32Array, b: Uint32Array): number {
  let n = 0;
  for (let i = 0; i < WORDS; i++) n += bitCount(a[i]! & b[i]!);
  return n / CELLS;
}

/** How much of the smaller of two outlines lies in the other. */
export function sharedOutline(a: Uint32Array, b: Uint32Array): number {
  return shared(a, b) / Math.max(1 / CELLS, Math.min(shared(a, a), shared(b, b)));
}

/** A box in shares of the photo. */
export interface PhotoBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** Without what lies in the boxes, where words stand on the photo: a letter is none of its things. */
export function besideWords<T extends Pick<ThingAnswer, 'bits' | 'area'>>(things: readonly T[], words: readonly PhotoBox[]): readonly T[] {
  if (words.length === 0) return things;
  const covered = new Uint32Array(WORDS);
  for (const { left, top, width, height } of words) {
    const from = thingCell(left, top), to = thingCell(left + width, top + height);
    for (let y = Math.floor(from / THING_PLANE); y <= Math.floor(to / THING_PLANE); y++) {
      for (let cell = y * THING_PLANE + (from % THING_PLANE); cell <= y * THING_PLANE + (to % THING_PLANE); cell++) covered[cell >>> 5]! |= 1 << (cell & 31);
    }
  }
  return things.filter((thing) => shared(thing.bits, covered) < 0.8 * thing.area);
}

/** Reads one of the finder's outlines; null when it misses its own point or is a speck. */
export function readThingAnswer(logits: Float32Array, candidate: number, iou: number, point: number, cell: number): ThingAnswer | null {
  const from = candidate * CELLS;
  if (!(logits[from + cell]! > 0)) return null;
  const bits = new Uint32Array(WORDS);
  let area = 0, sure = 0, maybe = 0;
  for (let i = 0; i < CELLS; i++) {
    const v = logits[from + i]!;
    if (v <= -1) continue;
    maybe++;
    if (v > 1) sure++;
    if (v > 0) { area++; bits[i >>> 5] = bits[i >>> 5]! | (1 << (i & 31)); }
  }
  if (area < SMALLEST * CELLS) return null;
  const runs = [0, 0, 0, 0];
  for (let i = 0; i < THING_PLANE; i++) {
    if (hasCell(bits, i)) runs[0]!++;
    if (hasCell(bits, CELLS - THING_PLANE + i)) runs[1]!++;
    if (hasCell(bits, i * THING_PLANE)) runs[2]!++;
    if (hasCell(bits, i * THING_PLANE + THING_PLANE - 1)) runs[3]!++;
  }
  return {
    point, candidate, iou: Math.min(1, iou), steady: sure / maybe, bits, area: area / CELLS,
    frame: runs.reduce((a, b) => a + b, 0) / (4 * THING_PLANE),
    // A few stray cells on a side are noise, not a thing that leaves the photo there.
    sides: runs.filter((cells) => cells > 4).length,
  };
}

export interface PhotoThing extends ThingAnswer {
  /** How many of the asked points lie in it, and how many of those answer with it as the whole thing. */
  inside: number;
  whole: number;
  /** Every point that answers with it, as a whole or as a part. */
  readonly points: Set<number>;
  person: number;
  score: number;
}

const ramp = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));
/** Overlap over union from which two outlines are the same thing. */
const SAME = 0.75;

/** The distinct outlines among all answers, the surest answer standing for each; `cells` are the asked points. */
export function distinctThings(answers: readonly ThingAnswer[], cells: readonly number[]): PhotoThing[] {
  const things: PhotoThing[] = [];
  const wholes = new Map<PhotoThing, Set<number>>();
  for (const answer of [...answers].sort((a, b) => b.iou * b.steady - a.iou * a.steady)) {
    let home = things.find((thing) => {
      const ratio = thing.area / answer.area;
      if (ratio < SAME || ratio > 1 / SAME) return false;
      const both = shared(thing.bits, answer.bits);
      return both >= SAME * (thing.area + answer.area - both);
    });
    if (!home) { home = { ...answer, inside: 0, whole: 0, points: new Set(), person: 0, score: 0 }; things.push(home); wholes.set(home, new Set()); }
    home.points.add(answer.point);
    if (answer.candidate === 0) wholes.get(home)!.add(answer.point);
  }
  for (const thing of things) {
    for (const cell of cells) if (hasCell(thing.bits, cell)) thing.inside++;
    thing.whole = wholes.get(thing)!.size;
  }
  return things;
}

function shareInside(bits: Uint32Array, map: Uint8Array): number {
  let sum = 0, cells = 0;
  for (let i = 0; i < CELLS; i++) if (hasCell(bits, i)) { sum += map[i]!; cells++; }
  return cells ? sum / cells / 255 : 0;
}

/**
 * How surely an outline is a person or a pet, 0 to 1. Cloth alone is not enough: a napkin and a rucksack read as
 * clothes, but only somebody alive shows hair or skin with them.
 */
export function personIn(bits: Uint32Array, people: PeopleMap): number {
  let best = 0;
  for (const look of people.looks) {
    const person = shareInside(bits, look.person);
    if (person > 0.35) best = Math.max(best, ramp(person, 0.35, 0.6) * ramp(shareInside(bits, look.living), 0.03, 0.09));
  }
  return best;
}

type Colour = readonly [number, number, number];

/** The larger of two colours' three channel differences, 0 to 1. */
const apart = (a: Colour, b: Colour) => Math.max(...a.map((v, c) => Math.abs(v - b[c]!))) / 255;

/** An outline's mean colour, the mean colour just around it, and the cells of that surround. */
export function surroundOf(bits: Uint32Array, colours: PlaneColours): { colour: Colour; around: Colour; ring: number[] } {
  const reach = 5;
  const within = [0, 0, 0], around = [0, 0, 0], ring: number[] = [];
  let cells = 0;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < THING_PLANE && y < THING_PLANE && hasCell(bits, y * THING_PLANE + x);
  for (let y = 0; y < THING_PLANE; y++) for (let x = 0; x < THING_PLANE; x++) {
    const cell = y * THING_PLANE + x;
    const inside = hasCell(bits, cell);
    if (!inside && !(at(x - reach, y) || at(x + reach, y) || at(x, y - reach) || at(x, y + reach))) continue;
    if (inside) cells++; else ring.push(cell);
    const into = inside ? within : around;
    for (let c = 0; c < 3; c++) into[c]! += colours[cell * 3 + c]!;
  }
  const mean = (sum: number[], n: number): Colour => [sum[0]! / (n || 1), sum[1]! / (n || 1), sum[2]! / (n || 1)];
  return { colour: mean(within, cells), around: ring.length ? mean(around, ring.length) : mean(within, cells), ring };
}

const BINS = 52;
/** The number of a color of this light and these two tints; differences of it are steps to the colors beside it. */
export const colorStep = (light: number, green: number, blue: number) => (light * BINS + green) * BINS + blue;

/** A cell's color as one number. Hue is a difference over the brightness, so a thing keeps it from its lit side to its shaded one. */
export function colorNumber(pixels: ArrayLike<number>, i: number, bytes: 3 | 4): number {
  const r = pixels[i * bytes]!, g = pixels[i * bytes + 1]!, b = pixels[i * bytes + 2]!, sum = r + g + b + 60;
  return colorStep(Math.floor((r + g + b) / 62), 25 + Math.round(((r - g) / sum) * 50), 25 + Math.round(((r + g - 2 * b) / (2 * sum)) * 50));
}

/** The share of colors two outlines on the plane (1 inside) have in common, of the one that shares less. Inner cells only. */
export function sharedColors(a: Uint8Array, b: Uint8Array, colours: PlaneColours): number {
  const read = (cells: Uint8Array) => {
    const count = new Map<number, number>();
    let area = 0;
    for (let i = THING_PLANE; i < CELLS - THING_PLANE; i++) {
      if (!cells[i] || !cells[i - 1] || !cells[i + 1] || !cells[i - THING_PLANE] || !cells[i + THING_PLANE]) continue;
      const key = colorNumber(colours, i, 3);
      count.set(key, (count.get(key) ?? 0) + 1);
      area++;
    }
    return { count, area };
  };
  const one = read(a), other = read(b);
  const taken = (from: typeof one, by: typeof one) => {
    let sum = 0;
    for (const [key, value] of from.count) {
      let near = 0;
      for (let l = -1; l <= 1; l++) for (let g = -1; g <= 1; g++) for (let u = -1; u <= 1; u++) near += by.count.get(key + colorStep(l, g, u)) ?? 0;
      sum += Math.min(value / from.area, near / by.area);
    }
    return sum;
  };
  return one.area && other.area ? Math.min(taken(one, other), taken(other, one)) : 0;
}

const isGround = (thing: PhotoThing) => thing.person < 0.4 && (thing.sides > 2 || thing.area > LARGEST || thing.frame > GROUND_FRAME);

/** Share of an outline's filled shape that is hole: a plate read without the food on it is mostly hole. */
export function holeShare(bits: Uint32Array): number {
  const open = new Uint8Array(CELLS);
  const stack: number[] = [];
  const visit = (cell: number) => { if (!open[cell] && !hasCell(bits, cell)) { open[cell] = 1; stack.push(cell); } };
  for (let i = 0; i < THING_PLANE; i++) { visit(i); visit(CELLS - 1 - i); visit(i * THING_PLANE); visit(i * THING_PLANE + THING_PLANE - 1); }
  for (let cell = stack.pop(); cell !== undefined; cell = stack.pop()) {
    const x = cell % THING_PLANE;
    if (x > 0) visit(cell - 1);
    if (x < THING_PLANE - 1) visit(cell + 1);
    if (cell >= THING_PLANE) visit(cell - THING_PLANE);
    if (cell < CELLS - THING_PLANE) visit(cell + THING_PLANE);
  }
  let filled = 0, holes = 0;
  for (let i = 0; i < CELLS; i++) if (!open[i]) { filled++; if (!hasCell(bits, i)) holes++; }
  return filled ? holes / filled : 0;
}

/** Fills in `person` and `score`: how likely a tap on each outline is what somebody wants. */
export function scoreThings(things: readonly PhotoThing[], people: PeopleMap | null, colours: PlaneColours): void {
  for (const thing of things) thing.person = people ? personIn(thing.bits, people) : 0;
  const ground = things.filter(isGround);
  const onGround = new Set<number>();
  for (const thing of ground) if (thing.whole > 0) thing.points.forEach((point) => onGround.add(point));
  const groundColours = ground.map((thing) => surroundOf(thing.bits, colours).colour);
  // Whole things most of their own points agree on; an outline inside one of them is a part of it.
  const wholes = things.filter((thing) => !ground.includes(thing) && thing.whole >= 2 && thing.whole >= 0.55 * thing.inside && thing.steady >= 0.55);
  for (const thing of things) {
    thing.score = 0;
    if (ground.includes(thing)) continue;
    const agree = thing.inside >= 2 ? Math.min(1, thing.whole / thing.inside) : 0;
    const sure = Math.max(thing.iou, 0.95 * agree) * ramp(thing.steady, 0.35, 0.9);
    const size = thing.area < 0.02 ? 0.35 + 0.65 * Math.sqrt(thing.area / 0.02) : 1 - 0.6 * ramp(thing.area, 0.3, LARGEST);
    const partly = thing.whole === 0 || thing.whole < 0.3 * thing.inside;
    let score = sure * size * (1 + thing.person) * (partly ? 0.7 : 1);
    // What the photo's frame cuts off comes after what stands free in it, and a mere part cut off is a bit of ground.
    if (thing.person < 0.4) score *= (1 - 0.6 * ramp(thing.frame, 0.08, GROUND_FRAME)) * (thing.sides > 1 ? 0.6 : thing.sides ? 0.7 : 1) * (partly && thing.sides ? 0.6 : 1);
    if (wholes.some((whole) => whole !== thing && whole.area > 1.2 * thing.area && shared(whole.bits, thing.bits) > 0.8 * thing.area)) score *= 0.4;
    // Everything below only takes away, and walks the whole plane: an outline already out is not looked at again.
    if (score < FLOOR) continue;
    const { colour, around, ring } = surroundOf(thing.bits, colours);
    const out = apart(colour, around);
    score *= (0.75 + 0.25 * ramp(out, 0.04, 0.2)) * (1 - 0.5 * ramp(holeShare(thing.bits), 0.15, 0.5));
    if (partly) {
      let asked = 0;
      thing.points.forEach((point) => { if (onGround.has(point)) asked++; });
      score *= 1 - (asked / thing.points.size) * (1 - ramp(out, 0.08, 0.25));
      // The wall seen through a handle: ringed by one thing, and the ground's own colour.
      if (groundColours.some((other) => apart(other, colour) < 0.1)
        && wholes.some((whole) => ring.filter((cell) => hasCell(whole.bits, cell)).length > 0.75 * ring.length)) score *= 0.3;
    }
    thing.score = score;
  }
}

/** Most extra questions the people map may ask: a crowd is one thing to tap, not twenty. */
const SPOTS_MOST = 5;

/**
 * Where the people map shows somebody no found thing covers: a walker far off falls between the grid's points. One
 * point deep inside each, the largest first, in shares of the photo; the finder is asked once more right there.
 */
export function unseenPeople(people: PeopleMap, found: readonly PhotoThing[]): { x: number; y: number }[] {
  const taken = found.filter((thing) => thing.person >= 0.4);
  const open = new Uint8Array(CELLS);
  for (const look of people.looks) for (let i = 0; i < CELLS; i++) if (look.person[i]! > 140) open[i] = Math.max(open[i]!, look.living[i]! > 20 ? 2 : 1);
  for (let i = 0; i < CELLS; i++) if (open[i] && taken.some((thing) => hasCell(thing.bits, i))) open[i] = 0;
  const spots: { cells: number; x: number; y: number }[] = [];
  for (let start = 0; start < CELLS; start++) {
    if (!open[start]) continue;
    const cells = [start];
    let living = 0;
    const mark = new Set(cells);
    open[start] = open[start]! + 2;
    for (let n = 0; n < cells.length; n++) {
      const cell = cells[n]!, x = cell % THING_PLANE;
      if (open[cell] === 4) living++;
      for (const next of [x > 0 ? cell - 1 : -1, x < THING_PLANE - 1 ? cell + 1 : -1, cell - THING_PLANE, cell + THING_PLANE]) {
        if (next < 0 || next >= CELLS || !open[next] || open[next]! > 2) continue;
        open[next] = open[next]! + 2;
        cells.push(next); mark.add(next);
      }
    }
    for (const cell of cells) open[cell] = 0;
    if (cells.length < 12 || living < 0.1 * cells.length) continue;
    // The cell with the most of the spot around it, so a bent figure is not asked about at the gap beside it.
    let best = start, most = -1;
    for (const cell of cells) {
      let around = 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (mark.has(cell + dy * THING_PLANE + dx)) around++;
      if (around > most) { most = around; best = cell; }
    }
    spots.push({ cells: cells.length, x: ((best % THING_PLANE) + 0.5) / THING_PLANE, y: (Math.floor(best / THING_PLANE) + 0.5) / THING_PLANE });
  }
  return spots.sort((a, b) => b.cells - a.cells).slice(0, SPOTS_MOST).map(({ x, y }) => ({ x, y }));
}

/** Below this an outline is not offered: a short row of sure things beats a full one. */
const FLOOR = 0.3;

/** At most `most` things, the likeliest first, none inside another. */
export function chooseThings(things: readonly PhotoThing[], most = PHOTO_THINGS_MOST): PhotoThing[] {
  const order = [...things].sort((a, b) => b.score - a.score);
  const chosen: PhotoThing[] = [];
  for (const thing of order) {
    if (thing.score < FLOOR || chosen.length >= most) break;
    if (!chosen.some((other) => shared(other.bits, thing.bits) > 0.5 * Math.min(other.area, thing.area))) chosen.push(thing);
  }
  return chosen;
}
