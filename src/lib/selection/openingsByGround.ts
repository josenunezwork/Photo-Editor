// Holes in a found thing that show the ground behind it: a mug's handle, the loop of a lid, a chair's arm. The ground is
// drawn on smoothly from all round the thing, so that light falling off across a wall is no difference. What hardly
// differs from it, ends in a plain step all round and lies behind a thin part of the thing is a hole. A white label on a
// white bottle has no such step; a print on a shirt has it, but lies far inside.

import { depthOf, lookAt, middle, offGround, type Box, type Look, type Photo } from './groundAround';
import { clearSubjectOpenings, type SubjectOpening } from './subjectOpenings';
import type { PhotoPart } from './thingFromCloseLook';

/** Longest side the photo is looked at in, in cells: the mean of each cell also takes out the grain. */
const LOOK = 800;
/** Room round the thing's box that is not yet read as ground, and how much further the ground is read, as shares of the box. */
const ROOM = 0.06, GROUND_ROOM = 0.2;
/** Differences from the ground at which a place is looked at, in Lab: a small one finds a flat hole, a large one the whole of a shaded one. */
const DIFFERENCES = [3, 5, 8, 12, 18, 26];
/** Median difference a hole may have, in Lab: paper between drawn lines and a lamp on a dark thing differ a little more. */
const SAME = 2.6;
/** With a sharper rim it may differ more, by this share of the step there, up to the second: in the bend of a handle lies the handle's own shade. */
const BY_RIM = 0.2, SHADED = 5;
/** The step at a hole's rim, as a share of the one at the thing's own outline, and in Lab: on white before white a gloss has as much of a rim as the thing. */
const STEP = 0.5, PLAIN = 5;
/** Share of a hole's rim that must lie in the thing, and of the hole that is not print or a speck. */
const ENCLOSED = 0.97, UNBROKEN = 0.97;
/** Between a hole and the outside the thing is no wider than half the hole and this share of the photo's longer side, along so much of its rim: a print or a glint lies far inside, or comes near at one end. */
const BEHIND = 0.006, BESIDE = 0.2;
/** A hole that the finder has opened by the first share needs no thin part; one of which less than the second is still filled has its line already. */
const BEGUN = 0.3, UNDONE = 0.2;
/** Least half width of a hole, as a share of that of a disc as large: the pages of a book between its covers is a strip. And the least in cells: what is narrower is a line in a print. */
const ROUND = 0.35, NARROW = 3;
/** From this share of the rectangle round it on, a place is a blank label, a screen or the inside of a frame, which look no different. */
const PANEL = 0.88;
/** Smallest hole, as a share of the longer side squared, and the largest, of the thing. */
const LEAST = 1.2e-4, MOST = 0.97;

/** The thing with every hole filled that it has already: one may be open only in part. */
function filledIn({ h, inside, w }: Look): Uint8Array {
  const out = new Uint8Array(w * h), queue: number[] = [];
  const reach = (i: number): void => { if (!inside[i] && !out[i]) { out[i] = 1; queue.push(i); } };
  for (let x = 0; x < w; x += 1) { reach(x); reach(w * h - w + x); }
  for (let y = 0; y < h; y += 1) { reach(y * w); reach(y * w + w - 1); }
  for (const i of queue) { const x = i % w; if (x) reach(i - 1); if (x < w - 1) reach(i + 1); if (i >= w) reach(i - w); if (i < w * h - w) reach(i + w); }
  return out.map(v => 1 - v);
}

/** What of `among` differs less than `most`, without bridges and specks of two cells. */
function likeGround(off: Float32Array, among: readonly number[], most: number, w: number): Uint8Array {
  const out = new Uint8Array(off.length);
  for (const i of among) if (off[i]! < most && off[i - 1]! < most && off[i + 1]! < most && off[i - w]! < most && off[i + w]! < most) out[i] = out[i - 1] = out[i + 1] = out[i - w] = out[i + w] = 1;
  return out;
}

/** The line round a place: its cells, the share of them that lie in the thing, and how large the place is with all it encloses. */
function rimOf(cells: readonly number[], { inside, w }: Look, { x0, x1, y0, y1 }: Box): { readonly rim: number[]; readonly enclosed: number; readonly filled: number; /** How far its middle lies from the line. */ readonly round: () => number } {
  const left = x0 - 3, top = y0 - 3, bw = x1 + 4 - left, bh = y1 + 4 - top, mark = new Uint8Array(bw * bh), around = [-1, 1, -bw, bw], rim: number[] = [];
  let edge = cells.map(i => { const x = i % w; return ((i - x) / w - top) * bw + x - left; }), held = 0, count = 0;
  for (const i of edge) mark[i] = 1;
  // The step is read two cells outward, past the soft line; what holds the place is asked right beside it, as a loop may be no wider.
  for (let ring = 2; ring < 4; ring += 1) {
    const next: number[] = [];
    for (const i of edge) for (const side of around) if (!mark[i + side]) { mark[i + side] = ring; next.push(i + side); }
    for (const i of next) { const at = (Math.floor(i / bw) + top) * w + i % bw + left; rim.push(at); if (ring === 2) { count += 1; held += inside[at]!; } }
    edge = next;
  }
  const out = new Uint8Array(bw * bh), queue = [0];
  out[0] = 1;
  for (const i of queue) for (const side of around) { const j = i + side; if (j >= 0 && j < out.length && !out[j] && mark[j] !== 1) { out[j] = 1; queue.push(j); } }
  return { rim, enclosed: held / Math.max(1, count), filled: out.length - queue.length, round: () => depthOf(mark.map(v => Number(v === 1)), bw, bh).reduce((most, v) => Math.max(most, v), 0) };
}

/** How much of the smallest rectangle round it, at any angle, a place fills. */
function ofRectangle(cells: readonly number[], w: number): number {
  let least = Infinity;
  for (let k = 0; k < 18; k += 1) {
    const c = Math.cos(k * Math.PI / 36), s = Math.sin(k * Math.PI / 36);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const i of cells) { const x = i % w, y = (i - x) / w, a = x * c + y * s, b = y * c - x * s; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    least = Math.min(least, (a1 - a0 + 1) * (b1 - b0 + 1));
  }
  return cells.length / least;
}

/** The holes of the thing in `on` (1 inside), those that it has already among them. With `unsure` also the places that may as well be a print or a blank label: a round hole far inside, a slot; they are `doubtful`, and nothing is opened by them alone. */
export function openingsByGround(on: Uint8Array, photo: Photo, unsure = false): SubjectOpening[] {
  const by = Math.max(1, Math.round(Math.max(photo.width, photo.height) / LOOK)), w = Math.floor(photo.width / by), h = Math.floor(photo.height / by);
  const n = w * h, sides = [-1, 1, -w, w];
  let left = w, right = -1, top = h, foot = -1;
  for (let y = 0, i = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1, i += 1) if (on[i]) { if (x < left * by) left = Math.floor(x / by); if (x >= (right + 1) * by) right = Math.min(w - 1, Math.floor(x / by)); top = Math.min(top, Math.floor(y / by)); foot = Math.min(h - 1, Math.floor(y / by)); }
  if (right < 0) return [];
  const grown = (share: number, least: number): Box => {
    const dx = Math.max(least, share * (right + 1 - left)), dy = Math.max(least, share * (foot + 1 - top));
    return { x0: Math.max(0, Math.floor(left - dx)), y0: Math.max(0, Math.floor(top - dy)), x1: Math.min(w, Math.ceil(right + 1 + dx)), y1: Math.min(h, Math.ceil(foot + 1 + dy)) };
  };
  const wide = grown(ROOM + GROUND_ROOM, 12), seen = lookAt(photo, on, by, w, h, wide), { inside: held, lab } = seen, inside = filledIn(seen), look = { ...seen, inside }, off = offGround(look, grown(ROOM, 5), wide);
  if (!off) return [];
  const area = inside.reduce((sum, v) => sum + v, 0);
  const apart = (a: number, b: number): number => Math.hypot(lab[a * 3]! - lab[b * 3]!, lab[a * 3 + 1]! - lab[b * 3 + 1]!, lab[a * 3 + 2]! - lab[b * 3 + 2]!);
  const step = (i: number): number => { const u = i % w, v = (i - u) / w; return u < 1 || v < 1 || u >= w - 1 || v >= h - 1 ? 0 : Math.max(apart(i - 1, i + 1), apart(i - w, i + w)); };
  const outline: number[] = [];
  let deep: Float32Array | null = null;
  for (let i = w; i < n - w; i += 1) if (inside[i] && sides.some(side => !inside[i + side])) outline.push(step(i));
  const own = middle(Float32Array.from(outline)), least = Math.max(w, h) ** 2 * LEAST, reach = Math.max(w, h) * BEHIND, found: { readonly cells: number[]; readonly box: Box; readonly sharp: number; readonly doubtful: boolean }[] = [];
  const among: number[] = [];
  for (let i = 0; i < n; i += 1) if (off[i]! < DIFFERENCES.at(-1)!) among.push(i);
  for (const most of DIFFERENCES) {
    const like = likeGround(off, among, most, w);
    for (const start of among) if (like[start]) {
      const cells = [start];
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      like[start] = 0;
      for (const i of cells) {
        const x = i % w, y = (i - x) / w;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (const side of sides) if (like[i + side]) { like[i + side] = 0; cells.push(i + side); }
      }
      if (cells.length < least || cells.length > area * MOST) continue;
      const box = { x0, y0, x1, y1 }, { enclosed, filled, rim, round } = rimOf(cells, look, box), sharp = middle(Float32Array.from(rim, step));
      if (enclosed < ENCLOSED || cells.length < filled * UNBROKEN || sharp <= Math.max(PLAIN, own * STEP) || middle(Float32Array.from(cells, i => off[i]!)) >= Math.max(SAME, Math.min(SHADED, sharp * BY_RIM))) continue;
      const half = round(), near = deep ??= depthOf(inside, w, h);
      if (half < NARROW) continue;
      const isHole = half >= ROUND * Math.sqrt(cells.length / Math.PI) && (cells.filter(i => !held[i]).length >= cells.length * BEGUN || rim.filter(i => near[i]! <= half + reach).length >= rim.length * BESIDE) && ofRectangle(cells, w) < PANEL;
      if (isHole || unsure) found.push({ cells, box, sharp, doubtful: !isHole });
    }
  }
  // Of places within each other the one with the sharpest rim.
  const taken = new Uint8Array(n);
  return found.sort((a, b) => b.sharp - a.sharp).filter(({ cells }) => { const isNew = !cells.some(i => taken[i]); if (isNew) for (const i of cells) taken[i] = 1; return isNew; }).map(({ box, cells, doubtful }) => {
    const all: number[] = [];
    for (const i of cells) { const u = i % w, from = (i - u) / w * by * photo.width + u * by; for (let y = 0; y < by; y += 1) for (let x = 0; x < by; x += 1) all.push(from + y * photo.width + x); }
    return { cells: all, box: { x0: box.x0 * by, y0: box.y0 * by, x1: (box.x1 + 1) * by - 1, y1: (box.y1 + 1) * by - 1 }, doubtful };
  });
}

/** The thing in a part of the photo (`near` in the small photo) at the photo's own size, open where the ground shows through it. `on` is the thing in the small photo. */
export function openToGround(thing: Uint8Array, part: Photo, on: Uint8Array, small: Photo, { h, w, x, y }: PhotoPart): Uint8Array {
  // The small photo may have a hole that the thing at full size has not: what is still filled there counts.
  const filled = (i: number): boolean => thing[Math.floor((Math.floor(i / small.width) - y + 0.5) * part.height / h) * part.width + Math.floor((i % small.width - x + 0.5) * part.width / w)]! >= 128;
  const openings = openingsByGround(on, small).filter(({ cells }) => cells.filter(filled).length >= Math.max(cells.length * UNDONE, Math.max(small.width, small.height) ** 2 * LEAST))
    .map(({ box, cells, doubtful }) => ({ doubtful, box: { x0: box.x0 - x, x1: box.x1 - x, y0: box.y0 - y, y1: box.y1 - y }, cells: cells.map(i => (Math.floor(i / small.width) - y) * w + i % small.width - x) }));
  return openings.length ? clearSubjectOpenings(thing, part, openings, w, h) : thing;
}
