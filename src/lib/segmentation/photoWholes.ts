/**
 * The parts of a photo's things put back together. Asked about a desk lamp or a sofa that fills a good part of the
 * photo, the object finder outlines the shade, the foot, a cushion, and at no point the whole. Asked about the same
 * photo at half its size it answers with the whole lamp from every part of it, only coarsely. So the small copy says
 * which parts are one thing and how far that reaches, and the finder's outlines on the photo itself draw its edge.
 *
 * What keeps a mug apart from the papers beside it, measured on sample photos: what the finder stands behind on the
 * photo itself (a cup, a shoe of a pair, a person) stays a thing of its own; the rest of a thing answers back with the
 * part, a neighbor does not; and two witnesses are heard, the small copy and its mirror image, because either alone now
 * and then takes glasses for a part of the mug beside them.
 *
 * Pure; runs in the finder's worker.
 */
import { THING_PLANE, hasCell, type PhotoThing, type PlaneColours, type ThingAnswer } from './photoThings';
import { sharedColors } from './wholeThing';

const CELLS = THING_PLANE * THING_PLANE;

/**
 * What the finder calls the whole thing at each of these places of the small copy or of its mirror image: its raw answer
 * laid over the photo's plane (above zero inside), or null where it misses the place.
 */
export type AskSmallPhoto = (places: readonly { readonly cell: number; readonly mirrored: boolean }[]) => Promise<(Float32Array | null)[]>;

export interface PhotoWhole {
  /** The parts it is made of, as places in the list that was handed in: the whole stands for them. */
  readonly parts: readonly number[];
  /** Its outline from the small copies, above zero where enough of their answers agree. */
  readonly plane: Float32Array;
  /** The same with its parts, and without the other things that lie on it, 1 inside. */
  readonly cells: Uint8Array;
}

/** What the small copy answered, and what its mirror image did. */
type Heard = readonly [Float32Array[], Float32Array[]];

/** The finder stands behind an outline that this share of its own points call the whole thing, two at least... */
const OWN_VOTES = 0.4;
/** ...and that is this sure and steady. */
const OWN_FIRM = 0.6;
/** Smaller parts are a handful of the small copy's cells, and what it says of them is chance. */
const FINEST = 0.003;
/** How surely two parts of one thing take each other in, both ways and by both witnesses, 0 to 1... */
const REACH = 0.5;
/** ...or this much on the average, where they touch and are made of the same material: this share of either's colors is the other's. */
const REACH_ALIKE = 0.25;
const ALIKE = 0.6;
/** A part alone has no other part to speak for it, so what it gains must answer back this surely. */
const REACH_ALONE = 0.75;
/** An answer counts for sure from this far above zero, and for nothing as far below it. */
const SURE = 2;
/** Places asked in one part, fewer in a small one and every third of them first, and in what a part or a whole gains. */
const PART_ASKS = 7;
const CELLS_AN_ASK = 80;
const GAIN_ASKS = 5;
/** The share of the answers that must take a cell in: for what a part gains, and for the whole's outline; two at least. */
const MOST = 0.45;
const AGREED = 0.25;
/** What a part alone gains is this much of it by both witnesses, or the small copy has only drawn its edge coarser... */
const GAINS = 0.15;
/** ...and this much of what either says is said by both. */
const SAME = 0.85;
/** A whole covers no more of the photo than this. */
const LARGEST = 0.5;
/** Ringed this far by another thing and this much redder, greener, yellower or bluer than it, a thing lies on it: a throw on a sofa. */
const LIES_ON = 0.45;
const OTHER_RED = 0.01;
const OTHER_YELLOW = 0.04;
/** Another thing of its own this small against the whole is a detail of it: a hinge taken for a face. */
const DETAIL = 0.05;

const isPerson = (thing: PhotoThing) => thing.person >= 0.4;

/** Whether the finder itself calls this a thing of its own. */
export const standsAlone = (thing: PhotoThing): boolean =>
  isPerson(thing) || (thing.whole >= 2 && thing.whole >= OWN_VOTES * thing.inside && thing.iou * thing.steady >= OWN_FIRM);

/** Whether the small copies are worth asking about this one. */
export const mayBePart = (thing: PhotoThing): boolean => !standsAlone(thing) && thing.area >= FINEST;

function planeCells(bits: Uint32Array): Uint8Array {
  const out = new Uint8Array(CELLS);
  for (let i = 0; i < CELLS; i++) if (hasCell(bits, i)) out[i] = 1;
  return out;
}

function countOf(cells: Uint8Array): number {
  let n = 0;
  for (const v of cells) n += v;
  return n;
}

function addTo(to: Uint8Array, cells: Uint8Array): void {
  for (let i = 0; i < CELLS; i++) if (cells[i]) to[i] = 1;
}

/** The share of `part` that lies in `cells`. */
function shareOf(part: Uint8Array, cells: Uint8Array): number {
  let all = 0, both = 0;
  for (let i = 0; i < CELLS; i++) if (part[i]) { all++; if (cells[i]) both++; }
  return all ? both / all : 0;
}

/** The cells within two of an outline, outside it. */
function rimOf(cells: Uint8Array): Uint8Array {
  const out = new Uint8Array(CELLS);
  for (let i = 0; i < CELLS; i++) {
    if (!cells[i]) continue;
    const x = i % THING_PLANE, y = (i - x) / THING_PLANE;
    for (let v = Math.max(0, y - 2); v <= Math.min(THING_PLANE - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(THING_PLANE - 1, x + 2); u++) if (!cells[v * THING_PLANE + u]) out[v * THING_PLANE + u] = 1;
  }
  return out;
}

/** What of `cells` hangs together with `from`; one empty cell does not part it. */
function hangingOn(from: Uint8Array, cells: Uint8Array): Uint8Array {
  const out = new Uint8Array(CELLS), queue: number[] = [];
  for (let i = 0; i < CELLS; i++) if (from[i]) { out[i] = 1; queue.push(i); }
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    const x = at % THING_PLANE, y = (at - x) / THING_PLANE;
    for (let v = Math.max(0, y - 2); v <= Math.min(THING_PLANE - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(THING_PLANE - 1, x + 2); u++) {
      const next = v * THING_PLANE + u;
      if (cells[next] && !out[next]) { out[next] = 1; queue.push(next); }
    }
  }
  return out;
}

/** `most` places spread evenly over an outline, a little inside its edge where it is wide enough. */
function placesIn(cells: Uint8Array, most: number): number[] {
  const inner = (i: number) => cells[i] && cells[i - 1] && cells[i + 1] && cells[i - THING_PLANE] && cells[i + THING_PLANE];
  let places: number[] = [];
  for (const step of [9, 5, 3, 2, 1]) {
    places = [];
    for (let y = step >> 1; y < THING_PLANE; y += step) for (let x = step >> 1; x < THING_PLANE; x += step) if (inner(y * THING_PLANE + x)) places.push(y * THING_PLANE + x);
    if (places.length >= most) break;
  }
  if (!places.length) for (let i = 0; i < CELLS; i++) if (cells[i]) places.push(i);
  return places.length <= most ? places : Array.from({ length: most }, (_, i) => places[Math.floor(((i + 0.5) * places.length) / most)]!);
}

/** The photo's sides an outline touches, as bits. */
function sidesOf(cells: Uint8Array): number {
  let sides = 0;
  for (let i = 0; i < THING_PLANE; i++) {
    if (cells[i]) sides |= 1;
    if (cells[CELLS - THING_PLANE + i]) sides |= 2;
    if (cells[i * THING_PLANE]) sides |= 4;
    if (cells[i * THING_PLANE + THING_PLANE - 1]) sides |= 8;
  }
  return sides;
}

/** Above zero where this share of the answers are, and as smooth as they: the cell's so-many-th largest value. */
function agreement(answers: readonly Float32Array[], share: number): Float32Array {
  const rank = Math.min(answers.length, Math.max(2, Math.ceil(share * answers.length)));
  const out = new Float32Array(CELLS).fill(-2 * SURE), best = new Float32Array(rank);
  if (rank) for (let cell = 0; cell < CELLS; cell++) {
    best.fill(-Infinity);
    for (const answer of answers) {
      let value = answer[cell]!;
      for (let k = 0; k < rank; k++) if (value > best[k]!) { const lower = best[k]!; best[k] = value; value = lower; }
    }
    out[cell] = best[rank - 1]!;
  }
  return out;
}

/** The middle tint of an outline's inner cells: red against green and yellow against blue, over the light. */
function tintOf(cells: Uint8Array, colours: PlaneColours): readonly [number, number] {
  const red: number[] = [], yellow: number[] = [];
  for (let i = THING_PLANE; i < CELLS - THING_PLANE; i++) {
    if (!cells[i] || !cells[i - 1] || !cells[i + 1] || !cells[i - THING_PLANE] || !cells[i + THING_PLANE]) continue;
    const r = colours[i * 3]!, g = colours[i * 3 + 1]!, b = colours[i * 3 + 2]!, light = r + g + b + 60;
    red.push((r - g) / light);
    yellow.push((r + g - 2 * b) / light);
  }
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
  return [middle(red), middle(yellow)];
}

/** How surely the answers take these cells in, 0 to 1. */
function reachOf(answers: readonly Float32Array[], cells: readonly number[]): number {
  let sum = 0;
  for (const answer of answers) for (const cell of cells) sum += Math.min(1, Math.max(0, (answer[cell]! + SURE) / (2 * SURE)));
  return sum / Math.max(1, answers.length * cells.length);
}

/** Takes what lies on a whole out of it, save where the whole's own parts are. */
function leaveOut({ cells, plane }: { readonly cells: Uint8Array; readonly plane: Float32Array }, lying: Uint8Array, own: Uint8Array): void {
  for (let i = 0; i < CELLS; i++) if (lying[i] && !own[i]) { cells[i] = 0; plane[i] = -SURE; }
}

/** What a part gains by the answers at its own places, as far as it hangs together with it. */
function gainOf(part: Uint8Array, answers: readonly Float32Array[]): Uint8Array {
  const plane = agreement(answers, MOST), all = Uint8Array.from(part, (v, cell) => (v || plane[cell]! > 0 ? 1 : 0));
  const out = hangingOn(part, all);
  for (let cell = 0; cell < CELLS; cell++) if (part[cell]) out[cell] = 0;
  return out;
}

/** The whole's outline by both witnesses: where they agree on the average. */
function outlineOf([plain, mirrored]: Heard): Float32Array {
  const a = agreement(plain, AGREED), b = agreement(mirrored, AGREED);
  return plain.length && mirrored.length ? a.map((v, cell) => (v + b[cell]!) / 2) : plain.length ? a : b;
}

/** The wholes that parts among `things` make up or belong to; `colours` is the photo at the plane's size. */
export async function wholesOfParts(things: readonly PhotoThing[], colours: PlaneColours, ask: AskSmallPhoto): Promise<PhotoWhole[]> {
  const parts = things.map((thing) => planeCells(thing.bits)), sizes = parts.map(countOf), rims = parts.map(rimOf);
  const cellsOf = parts.map((part) => [...part.keys()].filter((cell) => part[cell]));
  const loose = things.map((_, i) => i).filter((i) => mayBePart(things[i]!)).sort((a, b) => sizes[b]! - sizes[a]!);
  const answers = new Map<string, Float32Array | null>();
  const hear = async (cells: readonly number[]): Promise<Heard> => {
    const places = [...new Set(cells)].flatMap((cell) => [{ cell, mirrored: false }, { cell, mirrored: true }]).filter(({ cell, mirrored }) => !answers.has(`${cell}${mirrored}`));
    if (places.length) (await ask(places)).forEach((answer, i) => answers.set(`${places[i]!.cell}${places[i]!.mirrored}`, answer));
    const by = (mirrored: boolean) => cells.map((cell) => answers.get(`${cell}${mirrored}`)).filter((answer): answer is Float32Array => !!answer);
    return [by(false), by(true)];
  };
  const likeness = (a: Uint8Array, b: Uint8Array) => sharedColors(a, b, colours, THING_PLANE);
  /** Whether a thing lies on the rest and is another one. */
  const liesOn = (i: number, rest: Uint8Array) => {
    if (shareOf(rims[i]!, rest) < LIES_ON) return false;
    const [red, yellow] = tintOf(parts[i]!, colours), [itsRed, itsYellow] = tintOf(rest, colours);
    return Math.abs(red - itsRed) >= OTHER_RED || Math.abs(yellow - itsYellow) >= OTHER_YELLOW;
  };

  // A few questions first: most parts reach nothing, and then there is nothing more to ask.
  const heard = new Map<number, Heard>(), said = (i: number) => heard.get(i) ?? [[], []];
  const places = new Map(loose.map((i) => [i, placesIn(parts[i]!, Math.min(PART_ASKS, Math.max(3, Math.round(sizes[i]! / CELLS_AN_ASK))))]));
  for (const i of loose) heard.set(i, await hear(places.get(i)!.filter((_, k, all) => k % 3 === 1 || all.length < 3)));
  /** How surely two parts take each other in, by either witness. */
  const bothWays = (i: number, j: number) => ([0, 1] as const).map((by) => Math.min(reachOf(said(i)[by], cellsOf[j]!), reachOf(said(j)[by], cellsOf[i]!))) as [number, number];
  const pairs = loose.flatMap((i, k) => loose.slice(k + 1).map((j) => [i, j] as const));
  const open = loose.filter((i) => pairs.some(([a, b]) => (a === i || b === i) && Math.max(...bothWays(a, b)) >= REACH_ALIKE / 2)
    || said(i).some((answers) => countOf(gainOf(parts[i]!, answers)) >= GAINS * sizes[i]!));
  for (const i of open) heard.set(i, await hear(places.get(i)!));

  const home = things.map((_, i) => i);
  const root = (i: number): number => (home[i] === i ? i : root(home[i]!));
  for (const [i, j] of pairs) {
    if (!open.includes(i) || !open.includes(j)) continue;
    const a = parts[i]!, b = parts[j]!, [one, other] = bothWays(i, j);
    if (Math.min(one, other) < REACH && !((one + other) / 2 >= REACH_ALIKE && shareOf(b, rims[i]!) > 0 && likeness(a, b) >= ALIKE)) continue;
    // Two things that lie apart are two things, whatever the small copy makes of them.
    const plane = outlineOf([[...said(i)[0], ...said(j)[0]], [...said(i)[1], ...said(j)[1]]]), all = Uint8Array.from(plane, (v, cell) => (v > 0 || a[cell] || b[cell] ? 1 : 0));
    if (shareOf(b, hangingOn(a, all)) >= 0.5 && !liesOn(i, b) && !liesOn(j, a)) home[root(j)] = root(i);
  }
  /** What these parts make up: its outline and cells; null when a part alone gains nothing that answers back with it. */
  const wholeOf = async (group: readonly number[]): Promise<{ plane: Float32Array; cells: Uint8Array } | null> => {
    const cells = new Uint8Array(CELLS), by: Heard = [group.flatMap((j) => said(j)[0]), group.flatMap((j) => said(j)[1])];
    group.forEach((j) => addTo(cells, parts[j]!));
    if (group.length === 1) {
      const i = group[0]!, gains = by.map((answers) => gainOf(cells, answers)), gained = gains[0]!.map((v, cell) => v & gains[1]![cell]!);
      const either = gains[0]!.reduce((sum, v, cell) => sum + (v | gains[1]![cell]!), sizes[i]!);
      if (Math.min(...gains.map(countOf)) < GAINS * sizes[i]! || sizes[i]! + countOf(gained) < SAME * either || liesOn(i, gained)) return null;
      const back = await hear(placesIn(gained, GAIN_ASKS));
      if (Math.min(...back.map((answers) => reachOf(answers, cellsOf[i]!))) < REACH_ALONE) return null;
      back.forEach((answers, k) => by[k]!.push(...answers));
      addTo(cells, gained);
    }
    let plane = outlineOf(by);
    // What the whole's places agree on joins it and brings places of its own, until hardly anything is added.
    for (let round = 0; round < 2; round++) {
      const grown = Uint8Array.from(plane, (v, cell) => (v > 0 && !cells[cell] ? 1 : 0));
      addTo(cells, grown);
      if (countOf(grown) < GAIN_ASKS * CELLS_AN_ASK) break;
      (await hear(placesIn(grown, GAIN_ASKS))).forEach((answers, k) => by[k]!.push(...answers));
      plane = outlineOf(by);
    }
    return { plane, cells };
  };
  const without = (cells: Uint8Array, part: Uint8Array) => Uint8Array.from(cells, (v, cell) => (v && !part[cell] ? 1 : 0));
  const wholes: PhotoWhole[] = [], taken = new Set<number>();
  for (const i of open) {
    if (taken.has(i)) continue;
    let group = open.filter((j) => root(j) === root(i) && !taken.has(j));
    let made = await wholeOf(group);
    // A throw that spoke for the sofa under it is still no part of it.
    const lying = made && group.length > 1 ? group.filter((j) => liesOn(j, without(made!.cells, parts[j]!))) : [];
    if (lying.length) { group = group.filter((j) => !lying.includes(j)); made = group.length ? await wholeOf(group) : null; }
    if (!made || (lying.length && !group.includes(i))) continue;
    const { plane, cells } = made, size = countOf(cells), all = [...group];
    const own = new Uint8Array(CELLS);
    group.forEach((j) => addTo(own, parts[j]!));
    let another = false;
    for (const j of things.keys()) {
      if (group.includes(j)) continue;
      const inside = shareOf(parts[j]!, cells) >= 0.5;
      if (sizes[j]! < DETAIL * size) { if (inside) all.push(j); } else if (liesOn(j, without(cells, parts[j]!))) leaveOut(made, parts[j]!, own);
      else if (inside && !standsAlone(things[j]!)) all.push(j);
      // Holding another thing means the finder has taken the table with what stands on it.
      else if (inside) another = true;
    }
    if (another || size > LARGEST * CELLS || (sidesOf(cells) & ~sidesOf(own)) !== 0) continue;
    all.forEach((j) => taken.add(j));
    wholes.push({ parts: all, plane, cells });
  }
  return wholes;
}

/** This much of an outline lies in the whole when it is a piece of it, and it brings this much of the whole. */
const PIECE_INSIDE = 0.93;
const PIECE_BRINGS = 0.01;
const PIECES_MOST = 8;

/** The finder's outlines on the photo itself that draw a whole: its parts, then what else lies in it, the largest first. */
export function piecesOf(whole: PhotoWhole, things: readonly PhotoThing[], answers: readonly ThingAnswer[]): ThingAnswer[] {
  const { cells } = whole, drawn = new Uint8Array(CELLS), rim = rimOf(cells), size = countOf(cells);
  const pieces: ThingAnswer[] = [];
  const draw = (piece: ThingAnswer, sure: boolean) => {
    let all = 0, inside = 0, fresh = 0;
    for (let i = 0; i < CELLS; i++) if (hasCell(piece.bits, i)) { all++; if (cells[i] || rim[i]) inside++; if (cells[i] && !drawn[i]) fresh++; }
    if (!sure && (inside < PIECE_INSIDE * all || fresh < PIECE_BRINGS * size)) return;
    pieces.push(piece);
    for (let i = 0; i < CELLS; i++) if (hasCell(piece.bits, i)) drawn[i] = 1;
  };
  for (const part of whole.parts) draw(things[part]!, true);
  for (const answer of [...answers].sort((a, b) => b.area - a.area)) {
    if (pieces.length >= PIECES_MOST) break;
    if (answer.area * CELLS <= 1.1 * size && answer.area >= 0.001) draw(answer, false);
  }
  return pieces;
}

/** How far the small copy's outline steps back where the photo's own pieces draw the edge. */
const STEP_BACK = 1;

/** The whole's outline: what any of its pieces takes in (each one's raw answer on the photo), and the small copy's between them. */
export function wholePlane(whole: PhotoWhole, pieces: readonly Float32Array[]): Float32Array {
  const out = whole.plane.map((value) => value - STEP_BACK);
  for (const piece of pieces) for (let i = 0; i < CELLS; i++) if (piece[i]! > out[i]!) out[i] = piece[i]!;
  return out;
}
