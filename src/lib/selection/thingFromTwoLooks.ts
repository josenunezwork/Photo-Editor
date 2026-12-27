// The thing under a click, told in two ways: by color and edge (`own`), and by a finder that knows things (`marked`). The
// first ends where the color does, so it has the dial of a watch without its strap; the second knows the watch, but bites a
// corner off a cushion and lets go of the coffee in a cup. So neither is taken whole: each place where they differ is
// settled by itself.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Places that differ and are smaller than this share of the photo go to the outline that is the sharper one where both run side by side, this many pixels apart at most. */
const LEAST = 1e-4, BESIDE = 8;
/** Where both share less of the thing than this, color and edge have gone astray, and only fill holes in the finder's answer. */
const AGREED = 0.96;
/** Where they agree, the finder leaves out what ends outside in a line this weak beside the thing's whole outline, and weaker than its own: the shade on the table at the foot of a cup. */
const WEAK = 0.7;
/** How much sharper the finder's outline must be on the whole to be taken where both run side by side. */
const CLEARER = 1.03;
/** A gap in the thing shows the ground, perhaps in the thing's shade: its light as a share of that beside the thing, how far its hue may drift, in levels, and the step round it against the whole outline's. */
const DARKEST = 0.55, LIGHTEST = 1.1, SAME_HUE = 16, GAP_EDGE = 0.7;
/** Side of the squares the ground's color is averaged in. */
const TILE = 24;

/** Who has the last word on a cell: the sharper of both outlines, one of them, or nobody, for a gap. */
const SHARP = 0, OWN = 1, MARKED = 2, GAP = 3;

/** Both outlines are 0 to 255 at the photo's own size, `width` by `height`; `small` is the photo made smaller, where they are held against each other. */
export function thingFromTwoLooks(own: Uint8Array, marked: Uint8Array, width: number, height: number, small: Photo): Uint8Array {
  const { data, height: h, width: w } = small, n = w * h, least = n * LEAST, sides = [-1, 1, -w, w], mine = new Uint8Array(n), found = new Uint8Array(n);
  let both = 0, either = 0;
  // The outermost cells are left out, so that every other one has a neighbor on each side.
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const from = Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w);
    mine[y * w + x] = Number(own[from]! >= 128); found[y * w + x] = Number(marked[from]! >= 128);
    both += mine[y * w + x]! & found[y * w + x]!; either += mine[y * w + x]! | found[y * w + x]!;
  }
  const isRim = (i: number): boolean => i < w || i >= n - w || i % w === 0 || i % w === w - 1;
  /** The step in color across the line between a cell and the next one on that side, read a little way off it. */
  const step = (i: number, side: number): number => {
    const a = (i - side * 2) * 4, b = (i + side * 3) * 4;
    return a < 0 || b < 0 || a >= n * 4 || b >= n * 4 ? 0 : Math.hypot(data[a]! - data[b]!, data[a + 1]! - data[b + 1]!, data[a + 2]! - data[b + 2]!);
  };
  /** The mean step across a whole outline, and across the part of it that has the other one beside it. */
  const sharpness = (mask: Uint8Array, other: Uint8Array): readonly [number, number] => {
    let line = 0, steps = 0, shared = 0, sharedSteps = 0;
    for (let i = 0; i < n; i += 1) if (mask[i]) for (const side of sides) if (!mask[i + side] && !isRim(i + side)) {
      const across = step(i, side), outer = i + side * BESIDE;
      line += 1; steps += across;
      if (other[i - side * BESIDE] && outer >= 0 && outer < n && !other[outer]) { shared += 1; sharedSteps += across; }
    }
    return [steps / Math.max(1, line), sharedSteps / Math.max(1, shared)];
  };
  const [mean, markedBeside] = sharpness(found, mine), agreed = both >= either * AGREED, sharper = !agreed || markedBeside > CLEARER * sharpness(mine, found)[1] ? marked : own;
  const tw = Math.ceil(w / TILE), th = Math.ceil(h / TILE), sums = new Float64Array(tw * th * 4);
  for (let i = 0; i < n; i += 1) if (!found[i] && !mine[i]) {
    const t = (Math.floor(i / w / TILE) * tw + Math.floor(i % w / TILE)) * 4;
    for (let c = 0; c < 3; c += 1) sums[t + c]! += data[i * 4 + c]!;
    sums[t + 3]! += 1;
  }
  const isGround = (i: number): boolean => {
    const cx = Math.floor(i % w / TILE), cy = Math.floor(i / w / TILE);
    let r = 0, g = 0, b = 0, count = 0;
    for (let y = Math.max(0, cy - 2); y <= Math.min(th - 1, cy + 2); y += 1) for (let x = Math.max(0, cx - 2); x <= Math.min(tw - 1, cx + 2); x += 1) {
      const t = (y * tw + x) * 4;
      r += sums[t]!; g += sums[t + 1]!; b += sums[t + 2]!; count += sums[t + 3]!;
    }
    if (count < TILE * TILE / 4) return false;
    r /= count; g /= count; b /= count;
    const pr = data[i * 4]!, pg = data[i * 4 + 1]!, pb = data[i * 4 + 2]!, level = (r * pr + g * pg + b * pb) / Math.max(1, r * r + g * g + b * b);
    return level >= DARKEST && level <= LIGHTEST && Math.max(Math.abs(pr - r * level), Math.abs(pg - g * level), Math.abs(pb - b * level)) <= SAME_HUE;
  };
  /** Everything that hangs together with `start` and is `wanted`. */
  const gather = (start: number, taken: Uint8Array, wanted: (i: number) => boolean): number[] => {
    const cells = [start];
    taken[start] = 1;
    for (const i of cells) for (const side of sides) if (!isRim(i + side) && !taken[i + side] && wanted(i + side)) { taken[i + side] = 1; cells.push(i + side); }
    return cells;
  };
  const says = new Uint8Array(n), seen = new Uint8Array(n), shows = new Uint8Array(n), inGap = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || found[start] === mine[start]) continue;
    const adds = found[start]!, place = gather(start, seen, i => found[i] === adds && mine[i] !== adds);
    if (place.length < least) continue;
    if (adds) {
      // What the finder adds belongs to the thing, but for a gap that shows the ground: the loop at a shoe's heel.
      for (const i of place) { says[i] = MARKED; shows[i] = Number(isGround(i)); }
      for (const i of place) if (shows[i] && !inGap[i]) {
        const gap = gather(i, inGap, j => shows[j] === 1);
        let rim = 0, edge = 0, open = false;
        for (const k of gap) for (const side of sides) if (!shows[k + side]) { if (!found[k + side]) open = true; rim += 1; edge += step(k, side); }
        if (gap.length >= least && !open && edge >= rim * mean * GAP_EDGE) for (const k of gap) says[k] = GAP;
      }
      continue;
    }
    let left = 0, leftSteps = 0, kept = 0, keptSteps = 0;
    for (const i of place) for (const side of sides) {
      if (found[i + side]) { left += 1; leftSteps += step(i, side); } else if (!mine[i + side]) { kept += 1; keptSteps += step(i, side); }
    }
    // Without a line of its own on the outside it is a hole in the finder's answer.
    const who = kept && (!agreed || (left && keptSteps / kept < mean * WEAK && leftSteps / left > keptSteps / kept)) ? MARKED : OWN;
    for (const i of place) says[i] = who;
  }
  // A place reaches one cell further than it was seen to: its rim lies between the cells.
  const reach = says.slice();
  for (let i = w; i < n - w; i += 1) if (!says[i]) for (const side of sides) if (says[i + side] && says[i + side] !== GAP) reach[i] = says[i + side]!;
  const out = sharper.slice();
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor((y + 0.5) * h / height) * w;
    for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
      const who = reach[row + Math.floor((x + 0.5) * w / width)]!;
      if (who !== SHARP) out[i] = who === GAP ? own[i]! : (who === OWN ? own : marked)[i]!;
    }
  }
  return out;
}
