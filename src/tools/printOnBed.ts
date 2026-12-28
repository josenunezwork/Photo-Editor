import { rotatePointAround } from '@/lib/layer/layerTransform';
import type { PointShape, RectShape } from '@/model/Selection';
import type { StraightenSample } from './autoStraighten';
import { centeredRectForRatio } from './cropPresets';

/**
 * Finds a print that lies on a scanner bed: something with four straight edges, square to each other, on a ground that
 * is plain all round it. The paper's own edges say how it lies better than any horizon in the picture, and what is
 * beside them is not part of the photo. Corners may be torn off, and the lid may leave a soft shadow at the paper.
 */

/** The longer side of the sample this reads. In a smaller one a pixel is more than the white rim a crop may leave. */
export const PRINT_SAMPLE_EDGE = 1024;

/** Share of the scan's own rim where the bed must show, and how wide that rim is, as a share of the shorter side. */
const BED_ROUND = 0.92;
const RIM = 0.01;
/** Levels by which something must differ from the bed to lie on it: a multiple of the bed's grain, within these. */
const GRAIN = 5, LEAST_OFF = 6, MOST_OFF = 20;
/** The print covers at least this share of the scan, and anything else on the bed at most this share of the print. */
const LEAST_AREA = 0.12, OTHERS = 0.1;
/** Each side is looked at in this many places. A corner may be torn off, but this share of them must lie on one line. */
const PLACES = 96, STRAIGHT = 0.6;
/** How far from the line a place may lie, in pixels of the sample and as a share of the side: old prints have wavy edges. */
const WAVY = 1, WAVY_SHARE = 0.0015;
/** How far the four sides may be from square, and how little something may lean to stand level. */
const SQUARE = 0.7 * Math.PI / 180, LEVEL = 0.25 * Math.PI / 180;
/** The frame lies this many pixels of the sample inside the edges, so that no rim of the bed or its shadow shows. */
const INSIDE = 2;

export interface PrintOnBed {
  /** How far the print is turned, in radians, positive clockwise on screen. */
  readonly lean: number;
  /** Its corners in shares of the scan's width and height, from the top left one round clockwise. */
  readonly corners: readonly PointShape[];
}

/** One thing with four straight edges on a plain ground, seen straight on or at an angle. */
export interface SheetOnGround extends Pick<PrintOnBed, 'corners'> {
  /** The share of the picture it covers. */
  readonly area: number;
  /** How much the ground differs from place to place; 0 where it was painted. */
  readonly grain: number;
  /** The box round it: its turn, its half sides, and how far each edge leans from it, all angles in radians. */
  readonly turn: number;
  readonly half: PointShape;
  readonly leans: readonly number[];
}

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

interface BedTone {
  readonly middle: number;
  readonly across: number;
  readonly down: number;
}

/**
 * How far each pixel is off the bed's tone, which may get lighter to one side, and from how much on it is not the bed.
 * Null where no plain bed shows all round.
 */
function offBed({ width, height, data }: StraightenSample): { readonly off: Float32Array; readonly least: number; readonly grain: number; readonly tones: readonly BedTone[] } | null {
  const rim = Math.max(2, Math.round(Math.min(width, height) * RIM));
  const strips = [[0, 0, rim, height], [width - rim, 0, width, height], [0, 0, width, rim], [0, height - rim, width, height]] as const;
  const tones = [0, 1, 2].map((c) => {
    const [left, right, top, bottom] = strips.map(([x0, y0, x1, y1]) => {
      const values: number[] = [];
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) values.push(data[(y * width + x) * 4 + c]!);
      return middleOf(values);
    }) as [number, number, number, number];
    return { middle: (left + right + top + bottom) / 4, across: right - left, down: bottom - top };
  });
  const off = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 3; c += 1) {
    const { middle, across, down } = tones[c]!;
    const i = y * width + x;
    off[i] = Math.max(off[i]!, Math.abs(data[i * 4 + c]! - middle - across * (x / width - 0.5) - down * (y / height - 0.5)));
  }
  const round: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x < rim || y < rim || x >= width - rim || y >= height - rim) round.push(off[y * width + x]!);
  const least = Math.max(LEAST_OFF, Math.min(MOST_OFF, middleOf(round) * GRAIN));
  const bed = round.filter((value) => value < least);
  return bed.length >= round.length * BED_ROUND ? { off, least, grain: bed.reduce((sum, value) => sum + value, 0) / bed.length, tones } : null;
}

/** The one large thing on the bed, as a mask. Holes in it, where its tone is the bed's, are part of it. */
function thingOn(width: number, height: number, off: Float32Array, least: number): Uint8Array | null {
  const stack = new Int32Array(width * height);
  /** 1 is bed; what lies on it is numbered from 2. */
  const what = new Int32Array(width * height);
  const spread = (from: number, mark: number, takes: (i: number) => boolean): number => {
    let count = 0;
    let size = 0;
    if (what[from] || !takes(from)) return 0;
    what[from] = mark;
    stack[count++] = from;
    while (count) {
      const i = stack[--count]!;
      size += 1;
      const x = i % width;
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= what.length || what[next] || !takes(next)) continue;
        what[next] = mark;
        stack[count++] = next;
      }
    }
    return size;
  };
  const plain = (i: number): boolean => off[i]! < least;
  for (let x = 0; x < width; x += 1) { spread(x, 1, plain); spread((height - 1) * width + x, 1, plain); }
  for (let y = 0; y < height; y += 1) { spread(y * width, 1, plain); spread(y * width + width - 1, 1, plain); }
  let [largest, second, mark] = [0, 0, 0];
  for (let i = 0, next = 2; i < what.length; i += 1) if (!what[i]) {
    const size = spread(i, next, () => true);
    if (size > largest) [second, largest, mark] = [largest, size, next];
    else second = Math.max(second, size);
    next += 1;
  }
  if (largest < width * height * LEAST_AREA || second > largest * OTHERS) return null;
  return Uint8Array.from(what, (value) => Number(value === mark));
}

/** The smallest upright box around the thing once it is turned back by an angle: roughly how it lies, and its half sides. */
function boxAround(width: number, height: number, mask: Uint8Array): { readonly turn: number; readonly center: PointShape; readonly half: PointShape } {
  const outline: PointShape[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = mask.subarray(y * width, (y + 1) * width);
    const from = row.indexOf(1);
    if (from >= 0) outline.push({ x: from, y: y + 0.5 }, { x: row.lastIndexOf(1) + 1, y: y + 0.5 });
  }
  let best = { turn: 0, center: { x: 0, y: 0 }, half: { x: 0, y: 0 } };
  let least = Infinity;
  for (let step = -90; step < 90; step += 1) {
    const turn = step * Math.PI / 360;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const { x, y } of outline) {
      const along = x * cos + y * sin;
      const down = y * cos - x * sin;
      if (along < left) left = along;
      if (along > right) right = along;
      if (down < top) top = down;
      if (down > bottom) bottom = down;
    }
    const area = (right - left) * (bottom - top);
    if (area >= least) continue;
    least = area;
    const [along, down] = [(left + right) / 2, (top + bottom) / 2];
    best = { turn, center: { x: along * cos - down * sin, y: along * sin + down * cos }, half: { x: (right - left) / 2, y: (bottom - top) / 2 } };
  }
  return best;
}

/** The line that most of the points lie on, `y` over `x`, or null when too few of them agree. */
function lineThrough(points: readonly PointShape[], away: number): { readonly at: number; readonly slope: number } | null {
  let held: readonly PointShape[] = [];
  const some = points.filter((_, i) => i % 4 === 0);
  for (const a of some) for (const b of some) {
    if (b.x - a.x < 8) continue;
    const slope = (b.y - a.y) / (b.x - a.x);
    const near = points.filter((point) => Math.abs(point.y - a.y - slope * (point.x - a.x)) <= away);
    if (near.length > held.length) held = near;
  }
  if (held.length < PLACES * STRAIGHT) return null;
  const x = held.reduce((sum, point) => sum + point.x, 0) / held.length;
  const y = held.reduce((sum, point) => sum + point.y, 0) / held.length;
  const slope = held.reduce((sum, point) => sum + (point.x - x) * (point.y - y), 0) / held.reduce((sum, point) => sum + (point.x - x) ** 2, 0);
  return { at: y - slope * x, slope };
}

export function findSheetOnGround(sample: StraightenSample): SheetOnGround | null {
  const { width, height, data } = sample;
  if (Math.min(width, height) < 64) return null;
  const bed = offBed(sample);
  const mask = bed && thingOn(width, height, bed.off, bed.least);
  if (!mask) return null;
  const { turn, center, half } = boxAround(width, height, mask);

  const toneAt = (x: number, y: number, c: number): number => {
    const left = Math.max(0, Math.min(width - 2, Math.floor(x - 0.5)));
    const top = Math.max(0, Math.min(height - 2, Math.floor(y - 0.5)));
    const [u, v] = [Math.max(0, Math.min(1, x - 0.5 - left)), Math.max(0, Math.min(1, y - 0.5 - top))];
    const at = (dx: number, dy: number) => data[((top + dy) * width + left + dx) * 4 + c]!;
    return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
  };
  const lumaOf = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const bedLuma: BedTone = {
    middle: lumaOf(bed.tones[0]!.middle, bed.tones[1]!.middle, bed.tones[2]!.middle),
    across: lumaOf(bed.tones[0]!.across, bed.tones[1]!.across, bed.tones[2]!.across),
    down: lumaOf(bed.tones[0]!.down, bed.tones[1]!.down, bed.tones[2]!.down),
  };
  const bedLumaAt = (pt: PointShape) => bedLuma.middle + bedLuma.across * (pt.x / width - 0.5) + bedLuma.down * (pt.y / height - 0.5);
  const lumaAt = (pt: PointShape) => lumaOf(toneAt(pt.x, pt.y, 0), toneAt(pt.x, pt.y, 1), toneAt(pt.x, pt.y, 2));
  const edgeStep = bed.least * 2;
  /** The four edges, each seen from outside with the print below it: where it is over the middle of the box, and its slope. */
  const edges = [0, 1, 2, 3].map((side) => {
    const facing = turn + side * Math.PI / 2;
    const [cos, sin] = [Math.cos(facing), Math.sin(facing)];
    const [across, deep] = side % 2 ? [half.y, half.x] : [half.x, half.y];
    const place = (along: number, down: number): PointShape => ({ x: center.x + along * cos - down * sin, y: center.y + along * sin + down * cos });
    const maxShadow = Math.min(deep * 0.25, 42);
    const points: PointShape[] = [];
    for (let k = 0; k < PLACES; k += 1) {
      const along = across * 0.96 * (k / (PLACES - 1) * 2 - 1);
      let down = -deep - 3;
      const isPrint = (): boolean => {
        const { x, y } = place(along, down);
        return x >= 0 && y >= 0 && x < width && y < height && mask[Math.floor(y) * width + Math.floor(x)] === 1;
      };
      while (down < -deep * 0.6 && !isPrint()) down += 0.5;
      if (down >= -deep * 0.6) continue;
      // The paper's edge is where the tone changes most. A soft drop shadow darker than the bed may extend further out.
      const steps: { readonly at: number; readonly change: number; readonly brightens: boolean }[] = [];
      let end = down + 5;
      let seenEdge = false;
      const startLuma = lumaAt(place(along, down));
      let darkest = startLuma;
      let darkestAt = down;
      for (let at = down - 5; at <= end; at += 0.5) {
        const [from, to] = [place(along, at - 0.75), place(along, at + 0.75)];
        const change = Math.hypot(...[0, 1, 2].map((c) => toneAt(to.x, to.y, c) - toneAt(from.x, from.y, c)));
        steps.push({ at, change, brightens: lumaAt(to) > lumaAt(from) });
        if (at >= down - 2 && change >= edgeStep) seenEdge = true;
        if (!seenEdge && at >= down && end < down + maxShadow) {
          const here = place(along, at);
          const luma = lumaAt(here);
          if (luma < darkest - 0.5) { darkest = luma; darkestAt = at; }
          const isShadow = bedLumaAt(here) - luma > bed.least * 0.5;
          const hasDarkened = startLuma - darkest > bed.least * 0.5;
          if (isShadow && at - darkestAt <= (hasDarkened ? 12 : 2)) end = Math.min(down + maxShadow, at + 5);
        }
      }
      const near = steps.slice(0, 21);
      const nearMost = Math.max(...near.map(({ change }) => change));
      const shadowBed = bedLumaAt(place(along, darkestAt));
      const isDeepShadow = shadowBed - darkest >= Math.max(bed.least * 1.5, shadowBed * 0.15);
      const shadowExit = isDeepShadow ? steps.slice(21).filter(({ brightens }) => brightens) : [];
      const exitMost = shadowExit.length ? Math.max(...shadowExit.map(({ change }) => change)) : 0;
      const useSteps = exitMost > Math.max(edgeStep, nearMost * 2) ? steps : near;
      const most = Math.max(...useSteps.map(({ change }) => change));
      const first = useSteps.findIndex(({ change }, i) => change >= most * 0.6 && change >= (useSteps[i + 1]?.change ?? 0));
      points.push({ x: along, y: useSteps[first]!.at });
    }
    return lineThrough(points, WAVY + across * 2 * WAVY_SHARE);
  });
  if (!edges.every((edge) => edge !== null)) return null;
  const corners = edges.map((edge, side) => {
    // The edge before this one, seen from this one's side: there it stands upright at its left end.
    const before = edges[(side + 3) % 4]!;
    const down = (edge.at + edge.slope * before.at) / (1 + edge.slope * before.slope);
    const along = before.at - before.slope * down;
    const facing = turn + side * Math.PI / 2;
    return {
      x: (center.x + along * Math.cos(facing) - down * Math.sin(facing)) / width,
      y: (center.y + along * Math.sin(facing) + down * Math.cos(facing)) / height,
    };
  });
  const area = mask.reduce((sum, value) => sum + value, 0) / mask.length;
  return { area, corners, grain: bed.grain, half, leans: edges.map(({ slope }) => Math.atan(slope)), turn };
}

export function findPrintOnBed(sample: StraightenSample): PrintOnBed | null {
  const sheet = findSheetOnGround(sample);
  if (!sheet) return null;
  const { corners, grain, half, leans, turn } = sheet;
  const lengths = [half.x, half.y, half.x, half.y];
  const mean = leans.reduce((sum, lean, side) => sum + lean * lengths[side]!, 0) / (half.x + half.y) / 2;
  if (leans.some((lean) => Math.abs(lean - mean) > SQUARE)) return null;
  // A box or a cabinet cut out for a shop has four square edges too. But it stands level, and its ground has no grain.
  if (grain === 0 && Math.abs(turn + mean) < LEVEL) return null;
  return { lean: turn + mean, corners };
}

/** The largest upright frame of `ratio`, or of any shape, inside the print once the scan is turned by `angle` about its middle. */
export function frameInPrint({ corners }: PrintOnBed, size: { readonly width: number; readonly height: number }, angle: number, ratio: number | null): RectShape {
  const middle = { x: size.width / 2, y: size.height / 2 };
  const [a, b, c, d] = corners.map(({ x, y }) => rotatePointAround({ x: x * size.width, y: y * size.height }, middle, angle)) as [PointShape, PointShape, PointShape, PointShape];
  const inside = INSIDE * Math.max(1, Math.max(size.width, size.height) / PRINT_SAMPLE_EDGE);
  const left = Math.max(0, Math.ceil(Math.max(a.x, d.x) + inside));
  const top = Math.max(0, Math.ceil(Math.max(a.y, b.y) + inside));
  const room = {
    width: Math.max(1, Math.min(size.width, Math.floor(Math.min(b.x, c.x) - inside)) - left),
    height: Math.max(1, Math.min(size.height, Math.floor(Math.min(c.y, d.y) - inside)) - top),
  };
  const frame = centeredRectForRatio(ratio, room);
  return { ...frame, x: left + frame.x, y: top + frame.y };
}
