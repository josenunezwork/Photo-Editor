/**
 * Lays an image model's picture into the photo it was made from. Such a model always draws the whole picture again; the
 * person asked for one change. The changed part is found from the two pictures themselves and only that part is taken
 * from the reply, so everything else stays the photo.
 */
import { dilate, squaredDistanceTransformInto, SQUARED_DISTANCE_NO_SITE } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { gaussianBlurPlane } from '@/lib/pixelOps/imagePyramid';

/** A person's mark on the photo's grid, non-zero where they marked. */
export interface LaidInMark {
  readonly area: Uint8Array;
  /**
   * True: the mark points at one thing, so the change there counts whole and every other one is left out.
   * False: the mark bounds the change; any larger one is cut there, with a thin soft edge.
   * A mark is drawn by hand, so both have a little room (`LAY.markRoom`). A change that runs through the whole picture is
   * no one thing: there every mark bounds it.
   */
  readonly points: boolean;
  /**
   * The words move a thing: it goes from one place and comes to another, and only one of them is at the mark. Where they name a
   * place for it ("by a lake"), all around it may be new too.
   */
  readonly moves?: 'in-photo' | 'to-a-place' | null;
  /**
   * For a mark that points at a thing in a part of a larger photo, non-zero where the change may run: short of that part's
   * border, which is not the photo's own. A larger change is cut there, as at a mark that bounds.
   */
  readonly within?: Uint8Array;
}

/** A rectangle of whole photo pixels; `right` and `bottom` are the first ones past it. */
export interface LaidInRect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface LaidInReply {
  /** The rectangle of the photo that holds everything taken from the reply. */
  readonly rect: LaidInRect;
  /**
   * RGBA of that rectangle: the reply's colour, and in alpha how much of it shows over the photo. Where a see-through photo
   * keeps its own alpha, the colour is the one that looks like the reply under that alpha.
   */
  readonly pixels: Uint8Array;
  /** `whole`: nearly all of the photo changed (a style, the light), so the reply is shown whole. `nothing`: no change to show. */
  readonly extent: 'part' | 'whole' | 'nothing';
  /** The mark left out some of the change, by cutting through it or for being far from it; with `nothing`, all of it. */
  readonly cut: boolean;
  /** Share of the photo with any of the reply in it, 0 to 1. */
  readonly changedShare: number;
  /** Mean difference in levels between photo and reply where nothing changed. */
  readonly restDelta: number;
}

/** Lengths are for a photo whose long side is 2576 px, and scale with it. Levels are 0 to 255. */
const LAY = Object.freeze({
  referenceLongSide: 2576,
  gridLongSide: 800,
  /** A difference that is a change by itself. */
  sureLevel: 16,
  /**
   * A softer one is a change where it covers this much of the photo, averaged over `softReach`: a surface that was only drawn
   * again cancels out there (under 4 in real replies), a new colour stays. Beside a change `softBeside` times as strong it is
   * the model's own doing.
   */
  softLevel: 4.5,
  softReach: 24,
  softShare: 0.001,
  softBeside: 3,
  /** A difference that belongs to a change it touches; for a soft change, half of that change's own. */
  nearLevel: 9,
  /** Dark cloth in front of dark wood differs little: there a small difference already counts. */
  darkLuma: 70,
  darkLevel: 3.2,
  nearReach: 110,
  /** A change this large is a new surface, as a backdrop is. */
  surfaceShare: 0.3,
  /** The photo is one plain surface from a cell of the grid to the next where no channel moves by more, and by no more than `plainRange` in all. */
  plainStep: 2,
  plainRange: 30,
  close: 14,
  grow: 14,
  /** A changed spot counts beside the largest one from this share of its weight (difference times area). */
  minWeightShare: 0.02,
  /** A lighter one within `nearReach` counts when the photo's colours there are this much more common where it changed than elsewhere. */
  ownColours: 4,
  minAreaShare: 0.00008,
  /** A backdrop may change around one small thing; only from this share on, everything changed. */
  wholeShare: 0.97,
  /**
   * Below that the rest has to be the photo still: this share of it in the photo's light, and this much of the fine detail
   * it has the photo's too. Real replies to one change had 0.93 and 0.76 and more; a new style or an evening light has next
   * to nothing of one of them, and is everything too.
   */
  restInLight: 0.6,
  restDetail: 0.3,
  /** In a part of a photo a large thing may fill most of it. There this share of the rim past `within` tells that all of it changed. */
  wholeRimShare: 0.5,
  /** The reply's light or colour moved this much everywhere: the change is the whole photo. */
  wholeToneLevels: 9,
  /** Two pictures have the same light where they are no further apart than this, averaged over `softReach`. */
  sameLight: 2,
  /** So a small thing that kept its colour before a backdrop with a new one is enough to tell that the light did not move. */
  keptVotes: 30,
  ring: 26,
  colourReach: 40,
  colourFade: 60,
  edge: 7,
  edgeEnd: 30,
  /** How far a limiting mark's soft edge reaches past it, and how far a change may run past it to stay whole: less than a brush is wide. */
  markEdge: 8,
  markRoom: 90,
  /** A change far from the mark that weighs about as much as the one at it is likely the same thing in another place, so the person hears of it. */
  asMuch: 0.7,
  /** Where the words move a thing, this much is it: it may stand out less where it is now. */
  movedTo: 0.2,
  /** Alpha from which the photo is solid: whoever cuts a thing out leaves its inside a little under 255. */
  solid: 250,
  detail: 1.3,
  maxSharpen: 0.8,
  /** Lost detail is measured this far around the change. */
  detailAround: 260,
});

interface Grid {
  readonly width: number;
  readonly height: number;
  readonly step: number;
  /** Grid pixels per pixel of a photo with the reference long side. */
  readonly unit: number;
}

type Planes = readonly [Float32Array, Float32Array, Float32Array];

/** Mean of each step x step block; the last block of a row or column may be smaller. */
function gridPlanes(rgba: Uint8Array, width: number, height: number, grid: Grid): Planes {
  const { step } = grid;
  const planes: Planes = [0, 1, 2].map(() => new Float32Array(grid.width * grid.height)) as unknown as Planes;
  for (let gy = 0; gy < grid.height; gy += 1) {
    const y1 = Math.min(height, (gy + 1) * step);
    for (let gx = 0; gx < grid.width; gx += 1) {
      const x1 = Math.min(width, (gx + 1) * step);
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = gy * step; y < y1; y += 1) for (let x = gx * step, at = (y * width + x) * 4; x < x1; x += 1, at += 4) {
        r += rgba[at]!; g += rgba[at + 1]!; b += rgba[at + 2]!; n += 1;
      }
      const to = gy * grid.width + gx;
      planes[0][to] = r / n; planes[1][to] = g / n; planes[2][to] = b / n;
    }
  }
  return planes;
}

const luma = (planes: Planes, at: number) => 0.299 * planes[0][at]! + 0.587 * planes[1][at]! + 0.114 * planes[2][at]!;
const blur = (data: Float32Array, grid: Grid, referencePixels: number): Float32Array =>
  gaussianBlurPlane({ width: grid.width, height: grid.height, data }, Math.max(0.3, referencePixels * grid.unit)).data;

/** What a see-through photo lets through, on the grid. */
interface SeeThrough {
  /** Cells where the photo shows nothing at all. */
  readonly empty: Uint8Array;
  /** Cells with a pixel in them, or right beside them, that is not solid. */
  readonly open: Uint8Array;
}

/** Null for a photo that is solid all over. */
function seeThroughOf(photo: Uint8Array, width: number, height: number, grid: Grid): SeeThrough | null {
  const least = new Uint8Array(grid.width * grid.height).fill(255), most = new Uint8Array(least.length);
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0, row = Math.floor(y / grid.step) * grid.width; x < width; x += 1, at += 4) {
    const i = row + Math.floor(x / grid.step), alpha = photo[at]!;
    if (alpha < least[i]!) least[i] = alpha;
    if (alpha > most[i]!) most[i] = alpha;
  }
  const open = least.map(alpha => (alpha < LAY.solid ? 1 : 0));
  return open.includes(1) ? { empty: most.map(alpha => (alpha <= 255 - LAY.solid ? 1 : 0)), open: dilate(open, grid.width, grid.height, 1.5) } : null;
}

const byte = (level: number): number => (level < 0 ? 0 : level > 255 ? 255 : Math.round(level));

const either = (one: Uint8Array | null, other: Uint8Array | null): Uint8Array | null => (one && other ? one.map((is, i) => is || other[i]!) : one ?? other);

/** A reply and its mark, on the grid. */
interface ReplyOnGrid extends Required<Pick<LaidInMark, 'points' | 'moves'>> {
  readonly reply: Uint8Array;
  /** `coveredCells`: a strip the reply does not reach is judged by the nearest place it does reach, so it is no change of its own. */
  readonly nearest: Int32Array | null;
  readonly behind: boolean;
  readonly planes: Planes;
  readonly smooth: Planes;
  readonly marked: Uint8Array | null;
  readonly within: Uint8Array | null;
}

interface ToneFit { readonly gain: number; readonly offset: number }

/** A reading of the reply's light. */
interface Light {
  /** What takes it to the photo's. */
  readonly fits: readonly ToneFit[];
  /** What still lies between the two then, per channel, and how much of it is left on average over `LAY.softReach`. */
  readonly gaps: Planes;
  readonly soft: Float32Array;
}

/**
 * Light that hardly moved, that moved a little, and any other. `looks`: how many levels a cell may be off and still count, look
 * by look. `upTo`: how far the line may move black or white, with room for a slope read from few tones where it matters less.
 */
const LIGHTS = [{ upTo: 5, looks: [5, 4, 3] }, { upTo: 25, looks: [10, 6, 5] }, { upTo: 100, looks: [40, 20, 12, 10] }] as const;

const AS_IT_CAME: readonly ToneFit[] = [0, 1, 2].map(() => ({ gain: 1, offset: 0 }));
/** At its ends the scale cuts a level off: there it only says "at least" or "at most" this. */
const cutHigh = (level: number) => level > 251, cutLow = (level: number) => level < 4;

/** Per channel, the straight line that takes the reply's levels to the photo's. A cell outside `skip` counts where all three agree. */
function toneFits(photo: Planes, reply: Planes, skip: Uint8Array | null, { upTo, looks }: typeof LIGHTS[number]): readonly ToneFit[] {
  const count = photo[0].length, stride = Math.max(1, Math.floor(count / 60_000)), candidates: number[] = [];
  let looked = 0;
  for (let i = 0; i < count; i += stride) if (!skip?.[i]) {
    looked += 1;
    if (!reply.some(plane => cutHigh(plane[i]!) || cutLow(plane[i]!))) candidates.push(i);
  }
  let fits = AS_IT_CAME;
  for (const tolerance of looks) {
    const agree = candidates.filter(i => fits.every(({ gain, offset }, channel) => Math.abs(photo[channel]![i]! - (reply[channel]![i]! * gain + offset)) <= tolerance)), n = agree.length;
    // Much of the photo has its light in common; what only a few cells share is their own.
    if (n < Math.max(200, looked / 10)) break;
    const next = photo.map((plane, channel) => {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const i of agree) { const x = reply[channel]![i]!, y = plane[i]!; sx += x; sy += y; sxx += x * x; sxy += x * y; }
      // Cells of one tone, as a plain backdrop has, tell no slope.
      const spread = n * sxx - sx * sx, gain = spread > n * n * 9 ? (n * sxy - sx * sy) / spread : 1;
      return { gain, offset: (sy - gain * sx) / n };
    });
    // Through the soft edge of a thing in a new colour goes a line too, but it moves the thing's own levels far.
    if (next.some(({ gain, offset }) => Math.max(Math.abs(offset), Math.abs(255 * gain + offset - 255)) > upTo)) break;
    fits = next;
  }
  return fits;
}

const levelled = (planes: Planes, fits: readonly ToneFit[]): Planes =>
  planes.map((plane, channel) => plane.map(value => value * fits[channel]!.gain + fits[channel]!.offset)) as unknown as Planes;

/** What lies between the photo and the reply taken through `fits`, signed. */
function gapsBetween(photo: Planes, reply: Planes, fits: readonly ToneFit[]): Planes {
  return photo.map((plane, channel) => {
    const { gain, offset } = fits[channel]!, came = reply[channel]!;
    return plane.map((was, i) => {
      const level = came[i]!, gap = level * gain + offset - was;
      return (cutHigh(level) && gap < 0) || (cutLow(level) && gap > 0) ? 0 : gap;
    });
  }) as unknown as Planes;
}

/** How far that is, over the three channels. */
const apart = (gaps: Planes): Float32Array => gaps[0].map((gap, i) => (Math.abs(gap) + Math.abs(gaps[1][i]!) + Math.abs(gaps[2][i]!)) / 3);

/** Fills holes that are small, or that differ enough inside to belong to the change; a large untouched hole stays the photo. */
function fillHoles(mask: Uint8Array, difference: Float32Array, grid: Grid, quietLevel: number): void {
  const outside = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) outside[i] = mask[i] ? 0 : 1;
  const { labels, components } = labelComponents(outside, grid.width, grid.height, 4);
  const sums = new Float64Array(components.length + 1);
  for (let i = 0; i < mask.length; i += 1) sums[labels[i]!]! += difference[i]!;
  const fills = components.map(hole => !hole.touchesFrame
    && (hole.pixels < mask.length * 0.01 || sums[hole.id]! / hole.pixels > quietLevel));
  for (let i = 0; i < mask.length; i += 1) if (labels[i]! > 0 && fills[labels[i]! - 1]) mask[i] = 1;
}

/** Squared distance from every grid pixel to the nearest pixel of `mask` that equals `wanted`. */
function squaredDistanceTo(mask: Uint8Array, grid: Grid, wanted: 0 | 1): Int32Array {
  const sites = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) sites[i] = (mask[i] ? 1 : 0) === wanted ? 1 : 0;
  return squaredDistanceTransformInto(sites, grid.width, grid.height, new Int32Array(mask.length));
}

/** Morphological closing that does not take the photo's edge for an edge of the change. */
function closed(mask: Uint8Array, grid: Grid, radius: number): Uint8Array {
  const wide = dilate(mask, grid.width, grid.height, radius);
  const inside = squaredDistanceTo(wide, grid, 0);
  for (let i = 0; i < wide.length; i += 1) wide[i] = mask[i] || inside[i]! > radius * radius ? 1 : 0;
  return wide;
}

function percentileOf(values: Float32Array, counts: (index: number) => boolean, share: number): number {
  const stride = Math.max(1, Math.floor(values.length / 40_000)), picked = new Float32Array(Math.ceil(values.length / stride));
  let count = 0;
  for (let i = 0; i < values.length; i += stride) if (counts(i)) { picked[count] = values[i]!; count += 1; }
  return count < 50 ? 0 : picked.subarray(0, count).sort()[Math.min(count - 1, Math.floor(count * share))]!;
}

/** A grid cell is marked when any photo pixel in it is. */
function gridMark(area: Uint8Array, width: number, grid: Grid): Uint8Array {
  const marked = new Uint8Array(grid.width * grid.height);
  for (let i = 0; i < area.length; i += 1) {
    if (area[i]) marked[Math.floor(Math.floor(i / width) / grid.step) * grid.width + Math.floor((i % width) / grid.step)] = 1;
  }
  return marked;
}

/** The connected pieces of `mask` that `mark` touches. */
function piecesTouching(mask: Uint8Array, mark: Uint8Array, grid: Grid): Uint8Array {
  const { labels, components } = labelComponents(mask, grid.width, grid.height, 8);
  const touched = new Uint8Array(components.length + 1);
  for (let i = 0; i < mask.length; i += 1) if (mark[i]) touched[labels[i]!] = 1;
  touched[0] = 0;
  return mask.map((_, i) => touched[labels[i]!]!);
}

/** The pieces of a change at the thing a mark points at: within `room` of the mark, or of such a piece, as its shadow is. */
function piecesAt(change: Uint8Array, marked: Uint8Array, grid: Grid, room: number): Uint8Array {
  const near = (area: Uint8Array) => Uint8Array.from(squaredDistanceTo(area, grid, 1), squared => (squared <= room * room ? 1 : 0));
  return piecesTouching(change, near(piecesTouching(change, near(marked), grid)), grid);
}

/**
 * The piece of `rest` that is most likely the other end of a move from `here`: strong, and about as large. Null when its share of
 * the weight at `here` lies outside this range.
 */
function otherEnd(rest: Uint8Array, here: Uint8Array, difference: Float32Array, grid: Grid, least: number, most: number): Uint8Array | null {
  const { labels, components, strength } = spotsOf(rest, difference, grid);
  const size = here.reduce((cells, is) => cells + is, 0), weight = here.reduce((sum, is, i) => (is ? sum + difference[i]! : sum), 0);
  let id = 0, likest = 0, its = 0;
  components.forEach(({ pixels }, at) => {
    const own = pixels * strength[at]!, alike = own * Math.min(size / pixels, pixels / size) ** 2;
    if (alike > likest) { id = at + 1; likest = alike; its = own; }
  });
  return id > 0 && its >= weight * least && its <= weight * most ? Uint8Array.from(labels, label => (label === id ? 1 : 0)) : null;
}

/** For each cell the reply does not cover whole, the nearest one that it does; for every other cell itself. */
function coveredCells(grid: Grid, { left, top, right, bottom }: LaidInRect): Int32Array {
  const x0 = Math.ceil(left / grid.step), y0 = Math.ceil(top / grid.step), x1 = Math.floor(right / grid.step) - 1, y1 = Math.floor(bottom / grid.step) - 1, none = x1 < x0 || y1 < y0;
  return Int32Array.from({ length: grid.width * grid.height }, (_, i) => {
    const x = i % grid.width, y = (i - x) / grid.width;
    return none ? i : Math.max(y0, Math.min(y1, y)) * grid.width + Math.max(x0, Math.min(x1, x));
  });
}

interface Spots {
  readonly labels: Int32Array;
  readonly components: ReturnType<typeof labelComponents>['components'];
  /** Mean of the field over each component, in their order. */
  readonly strength: readonly number[];
}

/** The connected spots of `mask`, and how strong `field` is in each. */
function spotsOf(mask: Uint8Array, field: Float32Array, grid: Grid): Spots {
  const { labels, components } = labelComponents(mask, grid.width, grid.height, 8);
  const sums = new Float64Array(components.length + 1);
  for (let i = 0; i < mask.length; i += 1) sums[labels[i]!]! += field[i]!;
  return { labels, components, strength: components.map(({ id, pixels }) => sums[id]! / pixels) };
}

const above = (field: Float32Array, level: number): Uint8Array => Uint8Array.from(field, value => (value > level ? 1 : 0));

/**
 * A new surface runs on through the plain parts of the photo it lies in, wherever `differs`. So no patch of the old one stays
 * where the two happen to be nearly alike, and past a line where they are quite alike it goes on. It starts well inside the
 * change, whose rim lies a little inside the thing before it, so that thing's outline stops it.
 */
function runOn(photo: Planes, mask: Uint8Array, differs: (cell: number) => boolean, grid: Grid): void {
  if (mask.reduce((cells, is) => cells + is, 0) < mask.length * LAY.surfaceShare) return;
  const inside = squaredDistanceTo(mask, grid, 0), rim = (LAY.softReach * grid.unit) ** 2;
  const passed = new Uint8Array(mask.length), begin = new Int32Array(mask.length), open: number[] = [];
  for (let i = 0; i < mask.length; i += 1) if (inside[i]! > rim) { passed[i] = 1; begin[i] = i; open.push(i); }
  while (open.length > 0) {
    const i = open.pop()!, x = i % grid.width, from = begin[i]!;
    for (const j of [x > 0 ? i - 1 : i, x + 1 < grid.width ? i + 1 : i, i - grid.width, i + grid.width]) {
      if (passed[j] !== 0 || photo.some(plane => Math.abs(plane[i]! - plane[j]!) > LAY.plainStep || Math.abs(plane[from]! - plane[j]!) > LAY.plainRange)) continue;
      passed[j] = 1;
      begin[j] = from;
      if (differs(j)) mask[j] = 1;
      open.push(j);
    }
  }
}

/** Adds the small spots beside a change in the colours of what changed: the backdrop in the gap of a handle, a dress behind the spokes of a wheel. */
function addSpotsAlike(photo: Planes, mask: Uint8Array, { labels, components }: Spots, beside: (cell: number) => boolean): void {
  const colour = (i: number) => photo.reduce((bin, plane) => bin * 16 + Math.min(15, Math.floor(plane[i]! / 16)), 0);
  const changed = new Float64Array(16 ** 3), rest = new Float64Array(16 ** 3), alike = new Float64Array(components.length + 1), isBeside = new Uint8Array(components.length + 1);
  let changedCells = 0, restCells = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]) { changed[colour(i)]! += 1; changedCells += 1; } else if (labels[i] === 0) { rest[colour(i)]! += 1; restCells += 1; }
  }
  for (let i = 0; i < mask.length; i += 1) if (labels[i]! > 0 && !mask[i]) {
    const bin = colour(i);
    if (changed[bin]! * restCells > rest[bin]! * changedCells * LAY.ownColours) alike[labels[i]!]! += 1;
    if (beside(i)) isBeside[labels[i]!] = 1;
  }
  const least = mask.length * LAY.minAreaShare;
  for (let i = 0; i < mask.length; i += 1) if (labels[i]! > 0) {
    const { pixels } = components[labels[i]! - 1]!;
    if (pixels >= least && isBeside[labels[i]!] && alike[labels[i]!]! * 2 > pixels) mask[i] = 1;
  }
}

/** Where the reply, read in this light, really differs from the photo, on the grid; null when nothing does. */
function changedArea(photo: Planes, { gaps, soft: softness }: Light, grid: Grid, marked: Uint8Array | null): { mask: Uint8Array; difference: Float32Array } | null {
  const count = grid.width * grid.height, difference = blur(apart(gaps), grid, 6);
  let mask: Uint8Array = new Uint8Array(count);
  const sure = spotsOf(above(difference, LAY.sureLevel), difference, grid), weights = sure.components.map(({ pixels }, at) => pixels * sure.strength[at]!);
  const heaviest = Math.max(0, ...weights), strongest = sure.strength[weights.indexOf(heaviest)] ?? 0;
  const counts = sure.components.map(({ pixels }, at) => weights[at]! >= heaviest * LAY.minWeightShare && pixels >= count * LAY.minAreaShare);
  for (let i = 0; i < count; i += 1) if (sure.labels[i]! > 0 && counts[sure.labels[i]! - 1]) mask[i] = 1;
  const soft = spotsOf(above(softness, LAY.softLevel), softness, grid);
  const softFrom = soft.components.map(({ pixels }, at) => (pixels < count * LAY.softShare || soft.strength[at]! * LAY.softBeside < strongest ? Infinity : soft.strength[at]! / 3));
  for (let i = 0; i < count; i += 1) if (soft.labels[i]! > 0 && Math.min(softness[i]!, difference[i]!) > softFrom[soft.labels[i]! - 1]!) mask[i] = 1;
  if (marked) {
    // Whoever marks a crumb means the crumb: where nothing larger changed at the mark, whatever did counts.
    const atMark = dilate(marked, grid.width, grid.height, LAY.grow * grid.unit);
    if (!mask.some((is, i) => is && atMark[i])) piecesTouching(above(apart(gaps), LAY.sureLevel), atMark, grid).forEach((is, i) => { if (is) mask[i] = 1; });
  }
  if (!mask.includes(1)) return null;

  mask = closed(mask, grid, LAY.close * grid.unit);
  const reach = (LAY.nearReach * grid.unit) ** 2;
  const away = squaredDistanceTo(mask, grid, 1);
  const dark = (i: number) => luma(photo, i) + Math.min(0, luma(gaps, i)) < LAY.darkLuma;
  // A grainy photo differs from the smooth reply everywhere, so both small levels stay above what the untouched rest shows.
  const quiet = percentileOf(difference, i => away[i]! >= reach, 0.9);
  const quietDark = percentileOf(difference, i => away[i]! >= reach && dark(i), 0.9);
  const darkLevel = Math.max(LAY.darkLevel, quietDark * 1.4);
  fillHoles(mask, difference, grid, Math.max(3, quiet * 1.4));
  const { labels: ofChange, strength } = spotsOf(mask, difference, grid), near = strength.map(level => Math.max(Math.min(LAY.nearLevel, level / 2), quiet * 1.4));
  const open: number[] = [];
  for (let i = 0; i < count; i += 1) if (mask[i]) open.push(i);
  while (open.length > 0) {
    const i = open.pop()!, x = i % grid.width, y = (i - x) / grid.width;
    for (let side = 0; side < 4; side += 1) {
      const nx = x + (side === 0 ? -1 : side === 1 ? 1 : 0), ny = y + (side === 2 ? -1 : side === 3 ? 1 : 0);
      if (nx < 0 || ny < 0 || nx >= grid.width || ny >= grid.height) continue;
      const j = ny * grid.width + nx;
      if (mask[j] || away[j]! >= reach) continue;
      if (difference[j]! > near[ofChange[i]! - 1]! || (difference[j]! > darkLevel && dark(j))) { mask[j] = 1; ofChange[j] = ofChange[i]!; open.push(j); }
    }
  }
  runOn(photo, mask, i => Math.min(softness[i]!, difference[i]!) > LAY.sameLight, grid);
  addSpotsAlike(photo, mask, sure, i => away[i]! < reach);
  mask = closed(mask, grid, LAY.close * grid.unit);
  fillHoles(mask, difference, grid, Math.max(3, quiet * 1.4));
  return { mask: dilate(mask, grid.width, grid.height, LAY.grow * grid.unit), difference };
}

/** Reads grid fields at the photo's pixels, bilinearly, one row of a rectangle at a time. */
function rowReader(grid: Grid, left: number, width: number): (field: Float32Array, y: number, into: Float32Array) => void {
  const before = new Int32Array(width), after = new Int32Array(width), between = new Float32Array(width);
  for (let i = 0; i < width; i += 1) {
    const at = Math.max(0, Math.min(grid.width - 1, (left + i + 0.5) / grid.step - 0.5));
    before[i] = Math.floor(at); after[i] = Math.min(grid.width - 1, before[i]! + 1); between[i] = at - before[i]!;
  }
  return (field, y, into) => {
    const at = Math.max(0, Math.min(grid.height - 1, (y + 0.5) / grid.step - 0.5)), y0 = Math.floor(at), down = at - y0;
    const upper = y0 * grid.width, lower = Math.min(grid.height - 1, y0 + 1) * grid.width;
    for (let i = 0; i < width; i += 1) {
      const l = before[i]!, r = after[i]!, t = between[i]!;
      into[i] = (field[upper + l]! * (1 - t) + field[upper + r]! * t) * (1 - down) + (field[lower + l]! * (1 - t) + field[lower + r]! * t) * down;
    }
  };
}

/**
 * What the reply's colours need along the seam to meet the photo's, fading out toward the middle of the change. A change
 * the mark left out (`changed` but not in `mask`) says nothing about the seam.
 */
function seamColour(photo: Planes, reply: Planes, mask: Uint8Array, away: Int32Array, changed: Uint8Array, grid: Grid): Planes {
  const count = mask.length;
  const ringReach = (LAY.ring * grid.unit) ** 2;
  const inside = squaredDistanceTo(mask, grid, 0);
  const ring = new Float32Array(count);
  for (let i = 0; i < count; i += 1) if (!changed[i] && away[i]! <= ringReach) ring[i] = 1;
  const weight = blur(ring, grid, LAY.colourReach);
  return photo.map((plane, channel) => {
    const gap = new Float32Array(count);
    for (let i = 0; i < count; i += 1) gap[i] = plane[i]! - reply[channel]![i]!;
    const smooth = blur(gap, grid, 4);
    for (let i = 0; i < count; i += 1) smooth[i]! *= ring[i]!;
    const spread = blur(smooth, grid, LAY.colourReach);
    for (let i = 0; i < count; i += 1) {
      const depth = inside[i] === SQUARED_DISTANCE_NO_SITE ? Infinity : Math.sqrt(inside[i]!);
      spread[i] = weight[i]! < 1e-5 ? 0 : spread[i]! / weight[i]! * Math.exp(-depth / (LAY.colourFade * grid.unit));
    }
    return spread;
  }) as unknown as Planes;
}

/** Fine detail of a rectangle, from the luma alone, so sharpening with it cannot colour an edge. */
function detailOf(rgba: Uint8Array, width: number, rect: LaidInRect, sigma: number): Float32Array {
  const w = rect.right - rect.left, h = rect.bottom - rect.top, plane = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0, at = ((rect.top + y) * width + rect.left) * 4; x < w; x += 1, i += 1, at += 4) {
    plane[i] = 0.299 * rgba[at]! + 0.587 * rgba[at + 1]! + 0.114 * rgba[at + 2]!;
  }
  const low = gaussianBlurPlane({ width: w, height: h, data: plane }, sigma).data;
  for (let i = 0; i < plane.length; i += 1) plane[i]! -= low[i]!;
  return plane;
}

const wider = ({ left, top, right, bottom }: LaidInRect, by: number, width: number, height: number): LaidInRect =>
  ({ left: Math.max(0, left - by), top: Math.max(0, top - by), right: Math.min(width, right + by), bottom: Math.min(height, bottom + by) });

/** The photo's pixels that any cell with a value above zero can reach. */
function rectOf(field: ArrayLike<number>, grid: Grid, width: number, height: number): LaidInRect | null {
  let left = grid.width, top = grid.height, right = -1, bottom = -1;
  for (let y = 0, i = 0; y < grid.height; y += 1) for (let x = 0; x < grid.width; x += 1, i += 1) {
    if (!(field[i]! > 0)) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  return right < 0 ? null : wider({ left: left * grid.step, top: top * grid.step, right: (right + 1) * grid.step, bottom: (bottom + 1) * grid.step }, grid.step, width, height);
}

/**
 * Readies a photo for the reply that is on its way: whatever does not need the reply is worked out here, while waiting.
 * The returned call takes the reply as RGBA on the photo's grid, already moved onto the photo; `covered` says which part
 * of the photo it reaches when it had to be moved or came back in a frame.
 *
 * A photo that is see-through comes with the colours it has on white, which is how the model saw it. `behind`: the words ask
 * for something new behind what it shows, so the reply shows in full wherever the photo is not solid. Without that the photo
 * stays exactly as see-through as it is, whatever the model drew there.
 */
export function prepareLayIn(photo: Uint8Array, width: number, height: number): (reply: Uint8Array, mark?: LaidInMark | null, covered?: LaidInRect | null, behind?: boolean) => LaidInReply {
  const count = width * height, sizes = 'The reply and the photo have different sizes.';
  if (photo.length !== count * 4) throw new Error(sizes);
  const longSide = Math.max(width, height);
  const step = Math.max(1, Math.round(longSide / LAY.gridLongSide));
  const grid: Grid = {
    width: Math.ceil(width / step), height: Math.ceil(height / step), step, unit: longSide / LAY.referenceLongSide / step,
  };
  const gridCount = grid.width * grid.height, full: LaidInRect = { left: 0, top: 0, right: width, bottom: height };
  const smoothed = (planes: Planes) => planes.map(plane => blur(plane, grid, 3)) as unknown as Planes;
  const photoGrid = gridPlanes(photo, width, height, grid), smoothPhoto = smoothed(photoGrid);
  const detailSigma = Math.max(0.6, LAY.detail * longSide / LAY.referenceLongSide), photoDetail = detailOf(photo, width, full, detailSigma);
  const seeThrough = seeThroughOf(photo, width, height, grid), empty = seeThrough?.empty ?? null, filled = gridCount - (empty?.reduce((cells, is) => cells + is, 0) ?? 0);

  return (reply, mark = null, covered = null, behind = false) => {
    if (reply.length !== count * 4 || (mark && (mark.area.length !== count || (mark.within ?? mark.area).length !== count))) throw new Error(sizes);
    const planes = gridPlanes(reply, width, height, grid), came: ReplyOnGrid = {
      reply, behind, planes, smooth: smoothed(planes), moves: mark?.moves ?? null, nearest: covered && coveredCells(grid, covered),
      // What moves away is not held back where it was.
      points: mark !== null && (mark.points || Boolean(mark.moves)),
      marked: mark && gridMark(mark.area, width, grid), within: mark?.within ? gridMark(mark.within, width, grid) : null,
    };
    const light = lightOf(came), moved = light.fits.reduce((sum, { gain, offset }, channel) =>
      sum + photoGrid[channel]!.reduce((total, level, i) => (empty?.[i] ? total : total + Math.abs(level * gain + offset - level)), 0), 0) / 3 / filled;
    // A small shift of all the light is the model's; a large one is what was asked for, and stays. Where a mark points at one
    // thing, a large one is the model's as well. A shift that is the only change is always the one that was asked for.
    const inOldLight = moved <= LAY.wholeToneLevels || came.points ? lay(came, light, false) : null;
    return inOldLight && (inOldLight.extent !== 'nothing' || inOldLight.cut || moved <= LAY.sameLight) ? inOldLight
      : lay(came, readIn(AS_IT_CAME, came), true);
  };

  function readIn(fits: readonly ToneFit[], { smooth, nearest, behind }: ReplyOnGrid): Light {
    const stays = behind ? null : empty, between = gapsBetween(smoothPhoto, smooth, fits);
    const gaps = nearest || stays ? between.map(gap => gap.map((own, i) => (stays?.[i] ? 0 : nearest ? gap[nearest[i]!]! : own))) as unknown as Planes : between;
    return { fits, gaps, soft: apart(gaps.map(gap => blur(gap, grid, LAY.softReach)) as unknown as Planes) };
  }

  /**
   * The light of the reply, read beside the mark: the first reading that no later one, whose light moved more, outvotes. A cell
   * that only one of the two explains votes for that one, `LAY.keptVotes` times where the light moved less: then what is left
   * over is a thing in its new colour, however large. A cell that both explain, as white that stayed white, is for the light
   * that moved less. A line of cells does not vote: at the edge of a new colour the levels pass the old ones on their way.
   */
  function lightOf(came: ReplyOnGrid): Light {
    const skip = either(came.within ?? came.marked, empty), line = (LAY.close * grid.unit) ** 2;
    const read = (kind: typeof LIGHTS[number]) => {
      const light = readIn(toneFits(smoothPhoto, came.smooth, skip, kind), came);
      const same = Uint8Array.from(light.soft, (left, i) => (!skip?.[i] && left < LAY.sameLight ? 1 : 0)), deep = squaredDistanceTo(same, grid, 0);
      return { light, explains: same.map((is, i) => (is && deep[i]! > line ? 1 : 0)) };
    };
    const least = read(LIGHTS[0]);
    if (least.explains.reduce((cells, is) => cells + is, 0) * 2 >= filled) return least.light; // Half of the photo cannot be outvoted.
    const readings = [least, read(LIGHTS[1]), read(LIGHTS[2])];
    return readings.find((less, at) => readings.slice(at + 1).every(more => {
      let votes = 0;
      for (let i = 0; i < gridCount; i += 1) votes += less.explains[i] ? (more.explains[i] ? 1 : LAY.keptVotes) : -more.explains[i]!;
      return votes >= 0;
    }))!.light;
  }

  /** Has the reply another light than the photo where nothing changed, at some distance from the change? */
  function otherLight(soft: Float32Array, away: Int32Array): boolean {
    const far = (LAY.softReach * 2 * grid.unit) ** 2;
    let looked = 0, same = 0;
    for (let i = 0; i < gridCount; i += 1) if (away[i]! > far) { looked += 1; if (soft[i]! < LAY.sameLight) same += 1; }
    return looked >= 200 && same < looked * LAY.restInLight;
  }

  /**
   * How much of the reply's fine detail in the cells of `rect` that count is in the photo too, and at how many places it was
   * measured: 1 is all of it, and above 1 the photo's is stronger. The photo's own grain does not change that.
   */
  function detailFound(rect: LaidInRect, theirs: Float32Array, counts: (cell: number) => boolean): { found: number; places: number } {
    const rectWidth = rect.right - rect.left;
    let both = 0, own = 0, places = 0;
    for (let y = rect.top; y < rect.bottom; y += 1) {
      const cells = Math.floor(y / step) * grid.width;
      for (let x = rect.left + y % 3; x < rect.right; x += 3) {
        const their = theirs[(y - rect.top) * rectWidth + x - rect.left]!;
        if (Math.abs(their) < 2 || Math.abs(their) > 40 || !counts(cells + Math.floor(x / step))) continue;
        both += photoDetail[y * width + x]! * their; own += their * their; places += 1;
      }
    }
    return { found: both / own, places };
  }

  /** Lays the reply in with its levels taken to the photo's `light`. `newLight`: all of its light is new, and that is the change. */
  function lay({ reply, planes, marked, points: atOneThing, moves, within, behind, nearest }: ReplyOnGrid, light: Light, newLight: boolean): LaidInReply {
    const { fits } = light, changed = changedArea(smoothPhoto, light, grid, marked), open = behind ? seeThrough?.open : undefined;
    const all = either(changed?.mask ?? new Uint8Array(gridCount), open ? dilate(open, grid.width, grid.height, LAY.grow * grid.unit) : null)!;
    const sum = (plane: Uint8Array) => plane.reduce((total, value) => total + value, 0);
    let restSum = 0, restCount = 0;
    if (changed) for (let i = 0; i < gridCount; i += 1) if (!all[i]) { restSum += changed.difference[i]!; restCount += 1; }
    const restDelta = restCount > 0 ? restSum / restCount : 0;
    const laidIn = (laid: LaidInReply, inLight: readonly ToneFit[]) => Object.freeze(behind || !empty ? laid : asCutOut(laid, planes, inLight, empty));
    const whole = (): LaidInReply => {
      const pixels = new Uint8Array(reply);
      for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
      return laidIn({ rect: full, pixels, extent: 'whole', cut: false, changedShare: 1, restDelta }, AS_IT_CAME);
    };

    const beside = squaredDistanceTo(all, grid, 1), edgeEnd = (LAY.edgeEnd * grid.unit) ** 2;
    let throughout = newLight || (within
      ? sum(all.map((value, i) => (within[i] ? 0 : value))) / (gridCount - sum(within)) > LAY.wholeRimShare
      : sum(all) / gridCount > LAY.wholeShare || otherLight(light.soft, beside));
    // Where something new comes behind the whole photo, or the marked thing went somewhere else altogether, a mark says which thing is meant.
    const unbounded = () => !marked || (!within && (Boolean(open) || (moves !== null && (throughout || (moves === 'to-a-place' && sum(all) / gridCount > LAY.surfaceShare)))));
    if (throughout && unbounded()) return whole();
    // The change with its surroundings. Where nothing changed they tell whether the reply still is the photo, and how much fine detail it lost.
    const around = wider(rectOf(all, grid, width, height) ?? full, Math.ceil(LAY.detailAround * longSide / LAY.referenceLongSide), width, height), aroundWidth = around.right - around.left;
    const replyDetail = detailOf(reply, width, around, detailSigma), { found, places } = detailFound(around, replyDetail, cell => beside[cell]! > edgeEnd && (!nearest || nearest[cell] === cell));
    throughout ||= !within && places >= 100 && found < LAY.restDetail;
    if (throughout && unbounded()) return whole();
    const sharpen = places < 2000 ? 0 : Math.max(0, Math.min(LAY.maxSharpen, found - 1));

    let taken = all, leftOut = false;
    let limit: Float32Array | null = null;
    if (marked && !unbounded()) {
      const room = LAY.markRoom * grid.unit, points = atOneThing && !throughout;
      const bounds = points ? within : marked, past = bounds && squaredDistanceTo(bounds, grid, 1);
      let at = points ? piecesAt(taken, marked, grid, room) : piecesTouching(taken, marked, grid);
      if (changed && at.includes(1)) {
        const here = at, elsewhere = (least: number, most: number) => otherEnd(all.map((is, i) => (is && !at[i] ? 1 : 0)), here, changed.difference, grid, least, most);
        const there = moves !== null && points ? elsewhere(LAY.movedTo, Infinity) : null;
        if (there) at = either(here, piecesAt(all, there, grid, room))!;
        leftOut = elsewhere(LAY.asMuch, 1 / LAY.asMuch) !== null;
      }
      if (!past || at.every((value, i) => value === 0 || past[i]! <= room * room)) taken = at;
      else {
        const reach = Math.max(1, LAY.markEdge * grid.unit);
        limit = Float32Array.from(past, squared => Math.max(0, 1 - Math.sqrt(squared) / reach));
        taken = (points ? at : taken).map((value, i) => (limit![i]! > 0 ? value : 0));
      }
    }
    const nothing = (): LaidInReply => Object.freeze({ rect: { left: 0, top: 0, right: 1, bottom: 1 }, pixels: new Uint8Array(4), extent: 'nothing', cut: all.includes(1), changedShare: 0, restDelta });
    if (!taken.includes(1)) return nothing();

    const away = taken === all ? beside : squaredDistanceTo(taken, grid, 1);
    const soft = blur(Float32Array.from(taken), grid, limit ? LAY.edge / 3 : LAY.edge);
    // Nothing of a see-through place may shine through the new one behind it.
    for (let i = 0; i < gridCount; i += 1) soft[i] = away[i]! > edgeEnd ? 0 : (open?.[i] && taken[i] ? 1 : soft[i]!) * (limit?.[i] ?? 1);
    const rect = rectOf(soft, grid, width, height);
    if (!rect) return nothing();
    const beyond = nearest && Uint8Array.from(nearest, (cell, i) => (cell === i ? 0 : 1));
    const colour = seamColour(photoGrid, levelled(planes, fits), taken, away, either(all, either(empty, beyond))!, grid);

    const rectWidth = rect.right - rect.left, pixels = new Uint8Array(rectWidth * (rect.bottom - rect.top) * 4);
    const read = rowReader(grid, rect.left, rectWidth), shares = new Float32Array(rectWidth), seams = colour.map(() => new Float32Array(rectWidth));
    let shown = 0;
    for (let y = rect.top, to = 0; y < rect.bottom; y += 1) {
      read(soft, y, shares);
      colour.forEach((plane, channel) => read(plane, y, seams[channel]!));
      for (let i = 0; i < rectWidth; i += 1, to += 4) {
        const at = (y * width + rect.left + i) * 4, share = byte(shares[i]! * 255);
        if (share === 0) continue;
        shown += 1;
        const detail = sharpen * replyDetail[(y - around.top) * aroundWidth + rect.left - around.left + i]!;
        for (let channel = 0; channel < 3; channel += 1) {
          const { gain, offset } = fits[channel]!;
          pixels[to + channel] = byte(reply[at + channel]! * gain + offset + detail + seams[channel]![i]!);
        }
        pixels[to + 3] = share;
      }
    }
    return shown === 0 ? nothing() : laidIn({ rect, pixels, extent: 'part', cut: limit !== null || leftOut, changedShare: shown / count, restDelta }, fits);
  }

  /**
   * Lets a cut-out keep its own alpha: nothing shows where it shows nothing, and its soft rim, which the reply has mixed with
   * whatever the model drew around the thing, gets the colour of the thing alone.
   */
  function asCutOut(laid: LaidInReply, planes: Planes, fits: readonly ToneFit[], around: Uint8Array): LaidInReply {
    const { rect, pixels } = laid, wide = rect.right - rect.left, near = blur(Float32Array.from(around), grid, LAY.ring);
    const drawn = planes.map((plane, channel) => {
      const { gain, offset } = fits[channel]!, sum = blur(plane.map((level, i) => (around[i] ? level * gain + offset : 0)), grid, LAY.ring);
      return sum.map((level, i) => (near[i]! < 1e-3 ? 255 : level / near[i]!));
    });
    const read = rowReader(grid, rect.left, wide), rows = drawn.map(() => new Float32Array(wide));
    let shown = 0;
    for (let y = rect.top, to = 0; y < rect.bottom; y += 1) {
      drawn.forEach((plane, channel) => read(plane, y, rows[channel]!));
      for (let i = 0; i < wide; i += 1, to += 4) {
        const own = photo[(y * width + rect.left + i) * 4 + 3]!;
        if (own === 0) pixels[to + 3] = 0;
        else if (own < 255) rows.forEach((row, channel) => { pixels[to + channel] = byte((pixels[to + channel]! * 255 - row[i]! * (255 - own)) / own); });
        if (pixels[to + 3]! > 0) shown += 1;
      }
    }
    return { ...laid, changedShare: shown / count, extent: shown === 0 ? 'nothing' : laid.extent };
  }
}
