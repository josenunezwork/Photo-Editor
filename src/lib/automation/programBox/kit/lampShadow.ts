/**
 * How dark a floor is around a thing that stands on it under a wide lamp and in the light of a room. The thing stands as a few cards, one behind the other, on the
 * round of its foot. Each of many points of the lamp and of the room throws them on the floor; the darker a place, the more of those points it does not see.
 * So the shadow is deep where the foot stands, gets softer with every hand's breadth that throws it from higher up, and falls away from the lamp.
 */
import { floorBelow, floorUnder, type Floor } from './feet';
import type { Picture } from './pictures';

export interface Lamp {
  /** To where it falls: so far to the right, and so far back, for each pixel of the height of what throws it. */
  readonly right: number;
  readonly back: number;
  /** How wide the lamp is, measured in the same way: the wider, the softer. */
  readonly wide: number;
  /** How far the thing hangs above its floor, in its pixels. */
  readonly above: number;
  /** 1 as it usually is. */
  readonly strength: number;
  /** Only the dark line where the thing touches its floor, as in a room without a lamp: nothing higher up than this share of its height throws a shadow. */
  readonly low?: number;
}
/** `dark`, 0 to 1 as one sees it, in cells of `each` pixels; its first cell lies at `left`, `top` in the pixels of the thing. */
export interface Thrown { readonly dark: Float32Array; readonly width: number; readonly height: number; readonly left: number; readonly top: number; readonly each: number }

/** The thing has so many cells on its long side: a shadow is soft, and more of them change nothing that one sees. But the end of a leg is small, so on what it stands is read off finer ones. */
const CELLS = 200, FINE = 800;
/** Of the light of the floor so much comes from the lamp and so much from the room; the rest reaches it always. The last is what the line where the thing touches loses besides. */
const LAMP = 0.45, ROOM = 0.35, TOUCH = 0.6;
const LAMP_POINTS = 96, ROOM_POINTS = 80, /** What is high up is so many cards, one behind the other; near the floor the lamp does not blur them into one, and it takes more. */ CARDS = 4, MOST_CARDS = 14;
/** From its front to its back a thing measures about so much of its width at each height, and not only what its foot does: a bowl on a narrow foot throws a round shadow, and no streak. It is so deep from this share of its height on. */
const BODY = 0.6, SOON = 0.12;
/** Seen from above, its depth is a part of its height in the picture: were it deeper than this share, the shadow of a plate would show above the plate. */
const MOST_DEEP = 0.5;
/** What is thinner from above than this, as a share of the long side, is a rod across. */
const ROD = 0.025;
/** Lower than this over the floor no light of the room is reckoned with: its shadow would be long, and too faint to be seen. */
const LOWEST = 0.92;
/** The floor beside the thing, in lengths of its long side: past that nothing is dark enough. */
const BESIDE = 1.25, BEHIND = 0.55, BEFORE = 0.3;
/** Fainter than this it ends, or its edge would be seen on an even ground. */
const FAINT = 0.008, MOST = 0.985;
const GAMMA = 1 / 2.2, SOLID = 115;
/** From so many cells over the floor on, what is thrown is laid over itself so softly, in cells: else one sees the points of the lamp one by one, as ripples under a table. */
const SOFTLY = [[0, 0.8], [20, 1.8], [70, 3.5]] as const;

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Points spread evenly over a round place. */
const roundOf = (count: number, wide: number): (readonly [number, number])[] => Array.from({ length: count }, (_, n) => { const far = wide * Math.sqrt((n + 0.5) / count), turn = n * GOLDEN; return [far * Math.cos(turn), far * Math.sin(turn)] as const; });
/** The sky over the floor, each point for as much light as it gives: straight above the most. */
const ROOM_FROM = roundOf(ROOM_POINTS, LOWEST).map(([x, y]) => { const up = Math.sqrt(1 - x * x - y * y); return [x / up, y / up] as const; });
const LAMP_FROM = roundOf(LAMP_POINTS, 1);

/** The thing in cells, solid or not, as a picture whose alpha tells it. */
function inCells({ data, height, width }: Picture, most: number): { readonly cells: Picture; readonly each: number; readonly left: number; readonly top: number } | null {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at]! >= 128) { if (x < left) left = x; if (x >= right) right = x + 1; if (y < top) top = y; bottom = y + 1; }
  if (!right) return null;
  const each = Math.max(1, Math.max(right - left, bottom - top) / most), w = Math.max(1, Math.round((right - left) / each)), h = Math.max(1, Math.round((bottom - top) / each)), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const from = top + Math.floor(y * (bottom - top) / h), to = Math.max(from + 1, top + Math.floor((y + 1) * (bottom - top) / h));
    for (let x = 0; x < w; x += 1) {
      const start = left + Math.floor(x * (right - left) / w), end = Math.max(start + 1, left + Math.floor((x + 1) * (right - left) / w));
      let sum = 0;
      for (let v = from; v < to; v += 1) for (let u = start, at = (v * width + start) * 4 + 3; u < end; u += 1, at += 4) sum += data[at]!;
      out[(y * w + x) * 4 + 3] = sum / ((to - from) * (end - start)) >= SOLID ? 255 : 0;
    }
  }
  return { cells: { width: w, height: h, left: 0, top: 0, data: out }, each, left, top };
}

/** Each value with a part of those beside it. */
function softened(of: Float32Array, width: number, height: number, by: number): Float32Array {
  const reach = Math.max(1, Math.ceil(by * 2.5)), kernel = Array.from({ length: reach + 1 }, (_, n) => Math.exp(-(n * n) / (2 * by * by))), all = kernel.reduce((sum, one, n) => sum + (n ? 2 : 1) * one, 0), start = of.findIndex((value) => value > 0), to = new Float32Array(of.length);
  if (start < 0) return to;
  // Most rows are empty.
  let end = of.length - 1;
  while (!of[end]) end -= 1;
  const top = Math.floor(start / width), bottom = Math.floor(end / width), across = new Float32Array(of.length);
  for (let y = top; y <= bottom; y += 1) for (let x = 0, p = y * width; x < width; x += 1, p += 1) {
    let sum = of[p]! * kernel[0]!;
    for (let n = 1; n <= reach; n += 1) sum += ((x >= n ? of[p - n]! : 0) + (x + n < width ? of[p + n]! : 0)) * kernel[n]!;
    across[p] = sum / all;
  }
  for (let y = Math.max(0, top - reach); y <= Math.min(height - 1, bottom + reach); y += 1) for (let x = 0, p = y * width; x < width; x += 1, p += 1) {
    let sum = across[p]! * kernel[0]!;
    for (let n = 1; n <= reach; n += 1) sum += ((y >= n ? across[p - n * width]! : 0) + (y + n < height ? across[p + n * width]! : 0)) * kernel[n]!;
    to[p] = sum / all;
  }
  return to;
}

/** On what the thing stands, in its coarse cells. */
function floorOf(thing: Picture, each: number, width: number): Floor {
  const { cells, each: fine } = inCells(thing, FINE)!, much = each / fine, { depth, flat, floor, isLoop, isOnLegs, stands, top } = floorUnder(cells.data, cells.width, cells.height), at = (x: number): number => Math.min(cells.width - 1, Math.floor((x + 0.5) * much)), coarse = (of: Float32Array): Float32Array => Float32Array.from({ length: width }, (_, x) => of[at(x)]! / much);
  return { depth: coarse(depth), flat, floor: coarse(floor), isLoop, isOnLegs, stands: [...new Set(stands.map((x) => Math.min(width - 1, Math.floor(x / much))))], top: top / much };
}

/** From which column of its picture to which the thing stands on its floor, all its feet; null where it shows none. */
export function footOf(thing: Picture): readonly [left: number, right: number] | null {
  const made = inCells(thing, FINE), stands = made ? floorUnder(made.cells.data, made.cells.width, made.cells.height).stands : [];
  return made && stands.length ? [made.left + stands[0]! * made.each, made.left + (stands.at(-1)! + 1) * made.each] : null;
}

/** Null where the picture holds nothing that throws a shadow. */
export function lampShadow(thing: Picture, { above, back, low, right, strength, wide }: Lamp): Thrown | null {
  const made = inCells(thing, CELLS);
  if (!made) return null;
  const { cells: { data, height, width }, each } = made, high = above / each, { depth, flat, floor, isLoop, isOnLegs, stands, top } = high < 1 ? floorOf(thing, each, width) : floorBelow(width, height), long = Math.max(width, height);
  const beside = Math.ceil(long * BESIDE) + 2, behind = Math.ceil(long * BEHIND * Math.max(flat, 0.3) / 0.3) + 2, w = width + beside * 2, h = height + behind + Math.ceil(long * BEFORE + high) + 2;
  // Each solid cell by its height above the floor that lies under it.
  const many = data.reduce((sum, one, at) => sum + (at % 4 === 3 && one ? 1 : 0), 0), xs = new Float32Array(many), heights = new Float32Array(many), feet = new Float32Array(many), deep = new Float32Array(many), cards = new Uint8Array(many);
  const footWide = isOnLegs || !stands.length ? width : stands.at(-1)! - stands[0]! + 1, solid = (x: number, y: number): boolean => data[(y * width + x) * 4 + 3]! > 0;
  const rows = Array.from({ length: height }, (_, y) => { const all: [number, number][] = []; for (let x = 0; x < width; x += 1) if (solid(x, y)) { const from = x; while (x < width && solid(x, y)) x += 1; all.push([from, x]); } return all; });
  // A ring and a strap are as deep as their band is thick, and not as it is long where it lies across.
  const thick = new Int32Array(width * height);
  for (let x = 0; x < width; x += 1) for (let y = 0; y < height; y += 1) { const from = y; while (y < height && solid(x, y)) y += 1; for (let v = from; v < y; v += 1) thick[v * width + x] = y - from; }
  /** How high it is over its floor in each column. */
  const tall = Float32Array.from({ length: width }, (_, x) => { let y = 0; while (y < height && !solid(x, y)) y += 1; return Math.max(0, floor[x]! - y); });
  let points = 0;
  // From the foot up: where two heights take the same light from one place, the lower one does.
  for (let y = height - 1; y >= 0; y -= 1) for (const [from, to] of rows[y]!) for (let x = from; x < to; x += 1) {
    const up = floor[x]! + high - y - 0.5;
    if (up < 0 || up > top || (low !== undefined && up > low * height)) continue;
    // Each piece of a row by itself is as deep as it is wide, and no deeper: a wire, a leg and the rim of a wheel throw a line.
    const own = thick[y * width + x]!, across = isLoop || own < ROD * long ? Math.min(to - from, own) : to - from, isRound = high < 1 && top === Infinity;
    const round = isRound ? BODY * flat * Math.sqrt(1 - ((x + 0.5 - from) / (to - from) * 2 - 1) ** 2) * Math.min(1, up / (SOON * height)) : 0, foot = isRound ? Math.min(depth[x]!, flat * across) : depth[x]!;
    // Only what is wider than the foot stands out before it, as a bowl does and a box does not.
    xs[points] = x + beside + 0.5; heights[points] = up; feet[points] = floor[x]! + high - 1 + behind + round * Math.max(0, across - footWide) / 2; const all = Math.min(Math.max(foot, round * across), MOST_DEEP * tall[x]!); cards[points] = Math.min(MOST_CARDS, Math.max(CARDS, Math.ceil(all / Math.max(1.5, 2 * wide * flat * up)) + 1)); deep[points] = all / (cards[points]! - 1); points += 1;
  }
  const light = SOFTLY.map(() => new Float32Array(w * h)), seen = new Int32Array(w * h);
  let turn = 0;
  const throwFrom = (across: number, away: number, much: number): void => {
    turn += 1;
    // Before each point of the lamp the cards between the first and the last stand a little elsewhere, or one would see them one by one.
    const up = away * flat, off = (turn * 0.618) % 1 - 0.5;
    for (let n = 0; n < points; n += 1) {
      const lift = heights[n]!, x = xs[n]! + across * lift;
      if (x < 0 || x >= w) continue;
      const to = light[lift < SOFTLY[1][0] ? 0 : lift < SOFTLY[2][0] ? 1 : 2]!;
      for (let card = 0, last = cards[n]! - 1; card <= last; card += 1) {
        const y = feet[n]! - up * lift - (card && card < last ? card + off : card) * deep[n]!;
        if (y < 0 || y >= h) continue;
        const p = (y | 0) * w + (x | 0);
        // Two cards before one point of the lamp take it away once.
        if (seen[p] !== turn) { seen[p] = turn; to[p]! += much; }
      }
    }
  };
  if (low === undefined) for (const [x, y] of LAMP_FROM) throwFrom(right + x * wide, back + y * wide, LAMP / LAMP_POINTS);
  for (const [x, y] of ROOM_FROM) throwFrom(x, y, ROOM / ROOM_POINTS);
  const touches = new Float32Array(w * h);
  // Between two rows, as the outline of the foot runs.
  if (high < 1) for (const x of stands) { const at = floor[x]! - 0.5 + behind, row = Math.floor(at), p = row * w + x + beside; if (row >= 0 && row + 1 < h) { touches[p]! += 1 - at + row; touches[p + w]! += at - row; } }
  const line = softened(touches, w, h, 1.1), dark = new Float32Array(w * h), lost = new Float32Array(w * h);
  light.forEach((one, n) => { const soft = softened(one, w, h, Math.max(SOFTLY[n]![1], 0.8 + 0.07 * high)); for (let p = 0; p < lost.length; p += 1) lost[p]! += soft[p]!; });
  for (let p = 0; p < dark.length; p += 1) dark[p] = Math.max(0, 1 - (1 - Math.min(MOST, strength * (lost[p]! + TOUCH * line[p]!))) ** GAMMA - FAINT) / (1 - FAINT);
  return { dark, width: w, height: h, left: made.left - beside * each, top: made.top - behind * each, each };
}
