import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { findSubjectOpenings } from '@/lib/selection/subjectOpenings';
import { stepsTo } from '@/ui/canvas/put-behind-lazy/inFrontEdge';

// The finder draws a thing's outline on a coarse grid: it runs over the wall seen between two leaves, and leaves out the
// wax round a candle's wick; its closer look may drop the piped edge of a cushion that the first one had. Where the
// ground is calm, the photo itself says which is which.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** What a settled mark says of a pixel that is ground for certain, though the finder had marked it. */
export const OPEN_GROUND = -1;

/** Side of the squares in which the ground's colour is averaged. */
const TILE = 24;
/** Ground in the thing's shade is as dark as this share of the ground beside it, or lighter, and its hue as near as this, in levels. */
const DARKEST = 0.55, BRIGHTEST = 1.08, HUE_APART = 7;
/** Change from one pixel to the next at which a stretch of ground ends; the change within four pixels that is an edge. */
const STEP = 7, EDGE = 24;
/** Smallest pocket or piece, in pixels. */
const LEAST = 24;

/** A left-out piece: how far it may reach from the thing and how large it may be, as shares of the thing; share of its rim that must be an edge. */
const PIECE_REACH = 0.08, GREATEST_PIECE = 0.05, PIECE_EDGED = 0.5;
/** Ways out, of eight, on which the thing must be met for a place to lie in a hole or a gulf of it. */
const ENCLOSED = 7;
/** The mark ends a little inside the thing or outside it, by so many pixels; what lies nearer is no piece. */
const RIM = 3;
/** Most of the ground round the thing that may look unlike itself, as sand and gravel do, or lie at an edge, as in woven cloth: it would be taken for pieces. */
const RESTLESS = 0.1;
/** A dropped piece: least depth in pixels, less is only the difference of two outlines; share of it that must be unlike the ground. */
const PIECE_DEPTH = 6, PIECE_UNLIKE = 0.9;

/** A pocket of ground in the mark: share of its rim that must be an edge, most of the thing that it may take, and by how many levels it may be rougher or smoother than the ground outside. */
const POCKET_EDGED = 0.7, GREATEST_POCKET = 0.3, AS_ROUGH = 4;
/** Pockets with no way out are opened too once the open ones are this share of the thing; how large they may be, and how evenly lit. */
const LETS_THROUGH = 0.02, GREATEST_CLOSED = 0.05, EVEN = 0.05;

/** `mark` (0 to 1, as large as the photo) with the small pieces of the thing that it leaves out, and `OPEN_GROUND` where it holds the ground. `first` is the mark before the closer look. */
export function settleMark(mark: Float32Array, photo: Photo, first = mark): Float32Array {
  const { height: h, width: w } = photo, solid = Uint8Array.from(mark, (share) => Number(share >= 0.5)), out = mark.slice();
  let area = 0, left = w, right = 0, top = h, foot = 0;
  for (let i = 0; i < solid.length; i += 1) if (solid[i]) {
    const x = i % w, y = (i - x) / w;
    area += 1; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  if (!area) return mark;
  const reach = Math.max(RIM * 2, Math.min(250, Math.round((Math.max(right - left, foot - top) + 1) * PIECE_REACH)));
  const off = stepsTo(solid, 1, w, h, reach + 1), against = againstGround(off, reach, photo);
  for (const i of addPieces(solid, first, off, reach, area, against, photo)) out[i] = 1;
  for (const i of heldGround(solid, area, against, photo)) { solid[i] = 0; out[i] = OPEN_GROUND; }
  // The hole of a handle, the triangle under a bracket (flat studio ground, then patterned/shaded ground behind a thin loop).
  for (const { cells, doubtful } of findSubjectOpenings(Uint8Array.from(solid, (on) => on * 255), photo)) if (!doubtful) for (const i of cells) { solid[i] = 0; out[i] = OPEN_GROUND; }
  for (const i of openThinLoops(solid, area, right - left + 1, foot - top + 1, against, photo)) { solid[i] = 0; out[i] = OPEN_GROUND; }
  return out;
}

/** Each pixel against the ground beside the thing. */
interface AgainstGround {
  /** In levels, the brightness evened out. */
  readonly hueOff: Float32Array;
  /** In levels, as they are. */
  readonly apart: Float32Array;
  /** Brightness, 1 on average; no ground there is brighter than `BRIGHTEST`. */
  readonly level: Float32Array;
  /** Red, green and blue together of the brightest twentieth all round. */
  readonly brightest: number;
}

/** Adds to `solid` the pieces of the thing outside it: what `first` had of them, and what is unlike a calm ground, sharp, and ends by itself close by. Returns them. */
function addPieces(solid: Uint8Array, first: Float32Array, off: Uint8Array, reach: number, area: number, { apart, hueOff, level }: AgainstGround, photo: Photo): number[] {
  const { height: h, width: w } = photo, n = w * h, beside = [-1, 1, -w, w], step = stepIn(photo);
  // What is much darker than the ground is the thing's shadow.
  const unlike = (i: number) => level[i]! >= DARKEST && (hueOff[i]! > HUE_APART || level[i]! > BRIGHTEST);
  const atEdge = (i: number, d: number) => [1, 2, 3, 4].some((far) => step(i, i + d * far) >= EDGE);
  let round = 0, restless = 0, rough = 0;
  // Every fifth pixel tells enough.
  for (let i = w * 4; i < n - w * 4; i += 5) if (off[i]! <= reach && off[i]! > reach / 2 && i % w >= 4 && i % w < w - 4) {
    round += 1;
    if (unlike(i)) restless += 1;
    if (beside.some((d) => atEdge(i, d))) rough += 1;
  }
  if (restless > round * RESTLESS) return [];

  const added = droppedPieces(solid, first, unlike, w, h);
  for (const i of added) solid[i] = 1;
  if (rough > round * RESTLESS) return added;
  if (added.length) off = stepsTo(solid, 1, w, h, reach + 1);

  // Holes and gulfs in the mark that have the thing's own colour.
  const ways = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
  for (let i = 0; i < n; i += 1) {
    if (!off[i] || off[i]! > reach || !unlike(i)) continue;
    let met = 0, nearest = Infinity;
    for (const way of ways) for (let far = 1, j = i + way; far <= reach && j >= 0 && j < n && Math.abs(j % w - (j - way) % w) <= 1; far += 1, j += way) if (solid[j]) {
      const deeper = j + way * RIM;
      met += 1; nearest = Math.min(nearest, step(i, deeper >= 0 && deeper < n && solid[deeper] ? deeper : j));
      break;
    }
    if (met >= ENCLOSED && nearest < apart[i]! * 0.5) added.push(i);
  }
  for (const i of added) solid[i] = 1;
  if (added.length) off = stepsTo(solid, 1, w, h, reach + 1);

  const seen = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || off[start] !== RIM || !unlike(start)) continue;
    const cells = [start];
    let ends = true, joined = 0, rim = 0, edged = 0;
    seen[start] = 1;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!, x = i % w;
      if (off[i]! > reach || x < 4 || x >= w - 4 || i < w * 4 || i >= n - w * 4) { ends = false; continue; }
      for (const d of beside) {
        const j = i + d;
        if (off[j]! < RIM) { if (unlike(j) && beside.some((e) => off[j + e] === off[j]! - 1 && (solid[j + e] || unlike(j + e)))) joined += 1; continue; }
        if (unlike(j)) { if (!seen[j]) { seen[j] = 1; cells.push(j); } continue; }
        rim += 1;
        if (atEdge(i, d)) edged += 1;
      }
    }
    if (ends && joined >= RIM && cells.length >= LEAST && cells.length <= area * GREATEST_PIECE && edged >= rim * PIECE_EDGED) for (const i of cells) { solid[i] = 1; added.push(i); }
  }
  // With the rim that lies between them and the thing.
  for (let k = 0; k < added.length; k += 1) for (const d of beside) {
    const j = added[k]! + d;
    if (j >= 0 && j < n && !solid[j] && off[j]! < RIM && unlike(j)) { solid[j] = 1; added.push(j); }
  }
  return added;
}

/** What `first` holds and `solid` no longer does, where it is more than a strip and nothing like the ground. */
function droppedPieces(solid: Uint8Array, first: Float32Array, unlike: (i: number) => boolean, w: number, h: number): number[] {
  const gone = Uint8Array.from(solid, (on, i) => Number(!on && first[i]! >= 0.5));
  const depth = stepsTo(gone, 0, w, h, PIECE_DEPTH), { components, labels } = labelComponents(gone, w, h);
  const deep = new Uint8Array(components.length + 1), strange = new Uint32Array(components.length + 1), pieces: number[] = [];
  for (let i = 0; i < labels.length; i += 1) if (labels[i]) {
    if (depth[i] === PIECE_DEPTH) deep[labels[i]!] = 1;
    if (unlike(i)) strange[labels[i]!]! += 1;
  }
  for (let i = 0; i < labels.length; i += 1) if (deep[labels[i]!] && strange[labels[i]!]! >= components[labels[i]! - 1]!.pixels * PIECE_UNLIKE) pieces.push(i);
  return pieces;
}

/** The ground inside `solid`: what runs in under the outline without an edge between the two, and, in a thing of leaves or spokes, what lies behind crossing ones. */
function heldGround(solid: Uint8Array, area: number, { hueOff, level }: AgainstGround, photo: Photo): number[] {
  const { data, height: h, width: w } = photo, n = w * h, beside = [-1, 1, -w, w], step = stepIn(photo);
  const inFrame = (i: number) => i >= w * 6 && i < n - w * 6 && i % w >= 6 && i % w < w - 6;

  /** The ground's colours at the mouths, and for each pixel the place of the one it was reached from, plus 1. */
  const grounds: number[] = [], from = new Int32Array(n), run: number[] = [], mouths: Array<readonly [inside: number, out: number]> = [];
  const like = (i: number, at: number): boolean => {
    const gr = grounds[at]!, gg = grounds[at + 1]!, gb = grounds[at + 2]!, r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    const bright = (r * gr + g * gg + b * gb) / Math.max(1, gr * gr + gg * gg + gb * gb);
    // The mouth may lie in the thing's own shadow, and the ground further in be brighter, but always within the local ground's shadow range.
    return bright >= DARKEST && bright <= BRIGHTEST && level[i]! >= DARKEST && level[i]! <= BRIGHTEST && Math.max(Math.abs(r - gr * bright), Math.abs(g - gg * bright), Math.abs(b - gb * bright)) <= HUE_APART;
  };
  for (let i = 0; i < n; i += 1) if (solid[i] && inFrame(i)) for (const d of beside) {
    if (solid[i + d] || solid[i + d * 5] || step(i, i + d) > STEP) continue;
    // A white mug on a white wall has a faint edge just here, a wall has none.
    let across = 0;
    for (let c = 0; c < 3; c += 1) across = Math.max(across, Math.abs(data[(i - d) * 4 + c]! + data[i * 4 + c]! - data[(i + d) * 4 + c]! - data[(i + d * 2) * 4 + c]!) / 2);
    if (across > STEP) continue;
    const at = grounds.length;
    for (let c = 0; c < 3; c += 1) grounds.push([1, 2, 3, 4, 5].reduce((sum, far) => sum + data[(i + d * far) * 4 + c]! / 5, 0));
    if (!like(i, at)) continue;
    from[i] = at + 1; run.push(i); mouths.push([i, d]);
    break;
  }
  for (let k = 0; k < run.length; k += 1) {
    const i = run[k]!;
    if (inFrame(i)) for (const d of beside) if (solid[i + d] && !from[i + d] && step(i, i + d) <= STEP && like(i + d, from[i]! - 1)) { from[i + d] = from[i]!; run.push(i + d); }
  }

  const label = new Int32Array(n);
  let labels = 0;
  /** The stretch of `wanted` pixels round `start`, the share of its rim that is an edge, and how rough it is. */
  const pocketFrom = (start: number, wanted: (i: number, next: number) => boolean) => {
    const cells = [start];
    let rim = 0, edged = 0, outRim = 0, outOpen = 0, rough = 0, pairs = 0;
    labels += 1; label[start] = labels;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!;
      if (!inFrame(i)) continue;
      if (wanted(i, i + 1) && wanted(i, i - 1)) { rough += step(i - 1, i + 1); pairs += 1; }
      for (const d of beside) {
        const j = i + d;
        if (label[j] === labels) continue;
        if (!solid[j]) {
          outRim += 1;
          if (step(i, j) <= STEP) outOpen += 1;
          continue;
        }
        if (!label[j] && wanted(i, j)) { label[j] = labels; cells.push(j); continue; }
        rim += 1;
        if ([1, 2, 3, 4].some((far) => step(i, i + d * far) >= EDGE)) edged += 1;
      }
    }
    // A real pocket of background leaking inside an outline stays edgeless along its outside border; a pale shoe sole has a real outer edge.
    const openMouth = outRim === 0 || outOpen >= outRim * 0.55;
    return { cells, label: labels, rough: rough / Math.max(1, pairs), edged: openMouth && cells.length >= LEAST && edged >= rim * POCKET_EDGED };
  };
  const pockets: ReturnType<typeof pocketFrom>[] = [], outside = new Map<number, number[]>(), ground: number[] = [];
  for (const i of run) if (!label[i]) pockets.push(pocketFrom(i, (_, j) => from[j]! > 0));
  for (const [i, d] of mouths) {
    const steps = outside.get(label[i]!) ?? [];
    for (const far of [2, 3, 4, 5]) steps.push(step(i + d * far - 1, i + d * far + 1));
    outside.set(label[i]!, steps);
  }
  let roughest = 0;
  for (const { cells, edged, label: own, rough } of pockets) {
    const steps = outside.get(own)!.sort((a, b) => a - b);
    if (!edged || cells.length > area * GREATEST_POCKET || Math.abs(rough - steps[steps.length >> 1]!) > AS_ROUGH) continue;
    roughest = Math.max(roughest, rough);
    for (const i of cells) ground.push(i);
  }
  if (ground.length <= area * LETS_THROUGH) return ground;

  const same = (i: number) => hueOff[i]! <= HUE_APART && level[i]! >= DARKEST && level[i]! <= BRIGHTEST;
  for (let start = 0; start < n; start += 1) {
    if (label[start] || !solid[start] || !same(start) || !inFrame(start)) continue;
    const { cells, edged, rough } = pocketFrom(start, (i, j) => same(j) && step(i, j) <= STEP);
    if (!edged || cells.length > area * GREATEST_CLOSED || rough > roughest + AS_ROUGH) continue;
    let sum = 0, square = 0;
    for (const i of cells) { sum += level[i]!; square += level[i]! * level[i]!; }
    if (square / cells.length - (sum / cells.length) ** 2 <= EVEN * EVEN) for (const i of cells) ground.push(i);
  }
  return ground;
}

/** The greatest change of a channel between two pixels. */
function stepIn({ data }: Photo) {
  return (i: number, j: number): number => Math.max(Math.abs(data[i * 4]! - data[j * 4]!), Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!), Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!));
}

/** Compares every pixel with the ground beside the thing, away from the thing itself and its nearest shade. */
function againstGround(off: Uint8Array, reach: number, { data, height: h, width: w }: Photo): AgainstGround {
  const tw = Math.ceil(w / TILE), th = Math.ceil(h / TILE), sum = new Float64Array(tw * th * 5), lights = new Uint32Array(766);
  for (let i = 0; i < off.length; i += 1) if (off[i]! > reach / 2) {
    const x = i % w, t = (Math.floor((i - x) / w / TILE) * tw + Math.floor(x / TILE)) * 5, light = data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!;
    for (let c = 0; c < 3; c += 1) sum[t + c]! += data[i * 4 + c]!;
    sum[t + 3]! += 1; sum[t + 4]! += light * light; lights[light]! += 1;
  }
  let brightest = 765;
  for (let rest = lights.reduce((all, count) => all + count, 0) / 20; brightest > 0 && rest > 0; brightest -= 1) rest -= lights[brightest]!;

  /** Colour, and how much of what is brighter than it counts: little where the ground itself lies in light and shadow. */
  const tiles = new Float32Array(tw * th * 4).fill(-1);
  for (let cy = 0; cy < th; cy += 1) for (let cx = 0; cx < tw; cx += 1) for (let radius = 1; radius <= Math.max(tw, th); radius *= 2) {
    const total = [0, 0, 0, 0, 0];
    for (let ty = Math.max(0, cy - radius); ty <= Math.min(th - 1, cy + radius); ty += 1) for (let tx = Math.max(0, cx - radius); tx <= Math.min(tw - 1, cx + radius); tx += 1) {
      for (let c = 0; c < 5; c += 1) total[c]! += sum[(ty * tw + tx) * 5 + c]!;
    }
    const [r, g, b, count, square] = total as [number, number, number, number, number], light = (r + g + b) / count;
    if (count < TILE * TILE / 2) continue;
    const spread = Math.sqrt(Math.max(0, square / count - light * light)) / Math.max(1, light);
    tiles.set([r / count, g / count, b / count, (BRIGHTEST - 1) / (BRIGHTEST * (1 + 1.5 * spread) - 1)], (cy * tw + cx) * 4);
    break;
  }
  const hueOff = new Float32Array(w * h), level = new Float32Array(w * h), apart = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const x = i % w, t = (Math.floor((i - x) / w / TILE) * tw + Math.floor(x / TILE)) * 4, gr = tiles[t]!, gg = tiles[t + 1]!, gb = tiles[t + 2]!;
    if (gr < 0) continue;
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, bright = (r * gr + g * gg + b * gb) / Math.max(1, gr * gr + gg * gg + gb * gb);
    level[i] = bright <= 1 ? bright : 1 + (bright - 1) * tiles[t + 3]!;
    hueOff[i] = Math.max(Math.abs(r - gr * bright), Math.abs(g - gg * bright), Math.abs(b - gb * bright));
    apart[i] = Math.max(Math.abs(r - gr), Math.abs(g - gg), Math.abs(b - gb));
  }
  return { apart, brightest, hueOff, level };
}

/**
 * Enclosed handle or strap openings on patterned or shaded grounds where `findSubjectOpenings`'s flat-paper test abstains.
 * Runs at full mark resolution using `against`'s local tile ground, requires a thin rim on at least 3 of 4 cardinal sides
 * (excluding badges and interior panels), and checks both color and roughness against the ground right outside the rim.
 */
function openThinLoops(solid: Uint8Array, area: number, obw: number, obh: number, { hueOff, level }: AgainstGround, photo: Photo): number[] {
  const { data, height: h, width: w } = photo, n = w * h, step = stepIn(photo);
  if (area < 160 || w < 24 || h < 24) return [];
  const cand = new Uint8Array(n);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    if (solid[i] && solid[i - 1] && solid[i + 1] && solid[i - w] && solid[i + w] && level[i]! >= 0.42 && level[i]! <= 1.12 && hueOff[i]! <= 16) cand[i] = 1;
  }
  const { components, labels } = labelComponents(cand, w, h, 4);
  const reach = Math.max(6, Math.min(Math.round(Math.max(obw, obh) * 0.14), Math.round(Math.min(obw, obh) * 0.22)));
  const minArea = Math.max(36, Math.round(area * 0.006)), maxArea = area * 0.22;
  const outSeen = new Int32Array(n), out: number[] = [];
  const roughAt = (i: number): number => {
    const x = i % w, y = (i - x) / w;
    return (x + 1 < w ? step(i, i + 1) : 0) + (y + 1 < h ? step(i, i + w) : 0);
  };
  for (const { box, id, pixels } of components) {
    if (pixels < minArea || pixels > maxArea) continue;
    let touchesOut = false, perim = 0, edged = 0, thin = 0;
    const dTot = [0, 0, 0, 0], dThin = [0, 0, 0, 0], localOut: number[] = [];
    for (let y = box.y; y < box.y + box.height && !touchesOut; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * w + x;
      if (labels[i] !== id) continue;
      for (const [d, lim, k0] of [[-1, x, 0], [1, w - 1 - x, 1], [-w, y, 2], [w, h - 1 - y, 3]] as const) {
        if (labels[i + d] === id) continue;
        if (!solid[i + d]) { touchesOut = true; break; }
        perim += 1; dTot[k0]! += 1;
        let sharp = 0;
        for (let k = 1; k <= Math.min(4, lim); k += 1) sharp = Math.max(sharp, step(i, i + d * k));
        if (sharp >= 18) edged += 1;
        let k = 1;
        while (k <= Math.min(reach, lim) && solid[i + d * k]) k += 1;
        if (k <= reach && k <= lim && !solid[i + d * k]) {
          thin += 1; dThin[k0]! += 1;
          for (let t = 2; t <= 10 && k + t <= lim; t += 2) {
            const oj = i + d * (k + t);
            if (solid[oj]) break;
            if (outSeen[oj] !== id) { outSeen[oj] = id; localOut.push(oj); }
          }
        }
      }
    }
    const rSide = dTot.map((t, k) => dThin[k]! / Math.max(1, t));
    // A handle/strap loop protrudes outside the solid body: exactly 3 thin sides (1 thick body side), bounded well inside the object's span.
    const thinSides = rSide.filter((v) => v >= 0.45).length;
    if (touchesOut || !perim || edged < perim * 0.65 || thin < perim * 0.45 || thinSides !== 3 || localOut.length < 16) continue;
    if (box.width > obw * 0.65 || box.height > obh * 0.65) continue;
    let or = 0, og = 0, ob = 0, outRough = 0;
    for (const j of localOut) {
      or += data[j * 4]!; og += data[j * 4 + 1]!; ob += data[j * 4 + 2]!;
      outRough += roughAt(j);
    }
    or /= localOut.length; og /= localOut.length; ob /= localOut.length; outRough /= localOut.length * 2;
    let ir = 0, ig = 0, ib = 0, inRough = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * w + x;
      if (labels[i] !== id) continue;
      ir += data[i * 4]!; ig += data[i * 4 + 1]!; ib += data[i * 4 + 2]!;
      inRough += roughAt(i);
    }
    ir /= pixels; ig /= pixels; ib /= pixels; inRough /= pixels * 2;
    const bright = (ir * or + ig * og + ib * ob) / Math.max(1, or * or + og * og + ob * ob);
    if (bright < 0.42 || bright > 1.12 || Math.max(Math.abs(ir - or * bright), Math.abs(ig - og * bright), Math.abs(ib - ob * bright)) > 16) continue;
    // Reject openings whose color dominates the rest of the object (e.g. a white sign on a white wall).
    let sameAsObj = 0;
    for (let i = 0; i < n; i += 3) if (solid[i] && labels[i] !== id
      && Math.abs(data[i * 4]! - ir) <= 22 && Math.abs(data[i * 4 + 1]! - ig) <= 22 && Math.abs(data[i * 4 + 2]! - ib) <= 22) sameAsObj += 3;
    if (sameAsObj > (area - pixels) * 0.35) continue;
    const normInRough = inRough / Math.max(0.45, Math.min(1, bright));
    if ((outRough > 12 && normInRough < outRough * 0.3) || (outRough < 6 && normInRough > Math.max(18, outRough * 3.5))) continue;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * w + x;
      if (labels[i] === id || (solid[i] && Number(labels[i - 1] === id) + Number(labels[i + 1] === id) + Number(labels[i - w] === id) + Number(labels[i + w] === id) >= 3)) out.push(i);
    }
  }
  return out;
}
