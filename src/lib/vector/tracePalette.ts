/** Colors in OKLab, one entry per looked-at pixel. */
export interface PaletteSamples {
  readonly L: ArrayLike<number>;
  readonly a: ArrayLike<number>;
  readonly b: ArrayLike<number>;
  readonly weight: ArrayLike<number>;
}

export interface PaletteColor { L: number; a: number; b: number }

export interface LinearRgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

// Ottosson's OKLab matrices stay inline so `traceShapes.worker` does not pull `codec-worker-pack`
// via `src/lib/marketplace/color.ts`.
export function linearRgbToOklab(r: number, g: number, b: number): PaletteColor {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  };
}

export function oklabToLinearRgb(L: number, a: number, b: number): LinearRgbColor {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  };
}

/** Flat areas side by side are told apart by hue first. Counted plainly, blueberries go to the shadow of the table they lie on. */
const HUE = 3;
/** Side of the cells the colors are gathered in: under a step the eye sees between two flat areas. */
const CELL = 0.03;
/**
 * What counts is how many different colors a thing brings, not how much of the photo it covers: a table that fills two
 * thirds would otherwise take eight of twelve colors and leave none for the berries on it.
 */
const AREA = 0.4;
const ROUNDS = 24;

const apart = (L1: number, a1: number, b1: number, L2: number, a2: number, b2: number): number =>
  (L1 - L2) ** 2 + (HUE * (a1 - a2)) ** 2 + (HUE * (b1 - b2)) ** 2;

/** A flat color of a logo or a sign. */
export interface FlatColor extends PaletteColor {
  /** How much of the picture's flat places it fills, 0 to 1. */
  readonly share: number;
  /** Mean distance of its pixels from it. A shaded thing has wide ones. */
  readonly spread: number;
}

/** Nearer than this, two colors are one that JPEG has split. Without a flat place of its own, a color has to be further away. */
const SAME = 0.065, THIN = 0.2;

const distance = (one: PaletteColor, other: PaletteColor): number => Math.hypot(one.L - other.L, one.a - other.a, one.b - other.b);
const linearOf = ({ L, a, b }: PaletteColor): number[] => { const { b: blue, g, r } = oklabToLinearRgb(L, a, b); return [r, g, blue]; };

/** Whether a color is what a soft edge between two others looks like. */
function isMixOf(color: PaletteColor, one: PaletteColor, other: PaletteColor): boolean {
  const p = linearOf(color), from = linearOf(one), way = linearOf(other).map((value, i) => value - from[i]!);
  const length = way.reduce((sum, value) => sum + value * value, 0);
  if (length < 1e-4) return false;
  const at = way.reduce((sum, value, i) => sum + value * (p[i]! - from[i]!), 0) / length;
  if (at < 0.05 || at > 0.95) return false;
  const [r, g, b] = from.map((value, i) => value + at * way[i]!) as [number, number, number];
  return distance(color, linearRgbToOklab(r, g, b)) < 0.06;
}

interface ColorCell extends PaletteColor { readonly weight: number; readonly pixels: number }

/** Like colors together, the heaviest first. */
function cellsOf({ L, a, b, weight }: PaletteSamples): ColorCell[] {
  const gathered = new Map<string, { L: number; a: number; b: number; weight: number; pixels: number }>();
  for (let i = 0; i < L.length; i += 1) {
    const key = `${Math.round(L[i]! / 0.025)},${Math.round(a[i]! / 0.025)},${Math.round(b[i]! / 0.025)}`, w = weight[i]!;
    const cell = gathered.get(key) ?? { L: 0, a: 0, b: 0, pixels: 0, weight: 0 };
    cell.L += L[i]! * w; cell.a += a[i]! * w; cell.b += b[i]! * w; cell.weight += w; cell.pixels += 1;
    gathered.set(key, cell);
  }
  return [...gathered.values()].map((cell) => ({ ...cell, L: cell.L / cell.weight, a: cell.a / cell.weight, b: cell.b / cell.weight })).sort((one, other) => other.weight - one.weight);
}

/** The flat colors of a picture, the largest first. The samples' `weight` says how flat the place of each is, 0 to 1. */
export function flatColors(samples: PaletteSamples): FlatColor[] {
  const cells = cellsOf(samples), total = cells.reduce((sum, cell) => sum + cell.weight, 0);

  let colors: (PaletteColor & { weight: number; pixels: number; away: number })[] = [];
  for (const cell of cells) if (!colors.some((color) => distance(color, cell) < SAME)) colors.push({ L: cell.L, a: cell.a, b: cell.b, away: 0, pixels: 0, weight: cell.weight });
  for (let round = 0; round < 8; round += 1) {
    const sums = colors.map(() => ({ L: 0, a: 0, b: 0, away: 0, pixels: 0, weight: 0 }));
    for (const cell of cells) {
      const near = nearestColor(colors, cell), sum = sums[near]!;
      sum.L += cell.L * cell.weight; sum.a += cell.a * cell.weight; sum.b += cell.b * cell.weight; sum.weight += cell.weight; sum.pixels += cell.pixels;
      sum.away += distance(colors[near]!, cell) * cell.weight;
    }
    const settled = sums.filter((sum) => sum.weight > 0).map((sum) => ({ L: sum.L / sum.weight, a: sum.a / sum.weight, b: sum.b / sum.weight, away: sum.away / sum.weight, pixels: sum.pixels, weight: sum.weight }))
      .sort((one, other) => other.weight - one.weight);
    colors = settled.filter((color, i) => !settled.slice(0, i).some((larger) => distance(larger, color) < SAME));
  }
  const flatness = ({ pixels, weight }: { pixels: number; weight: number }) => weight / pixels;
  const flat = colors
    .filter((color, i) => color.weight / total >= 0.003 && !colors.some((one, j) => j !== i && colors.some((other, k) => k > j && k !== i
      && Math.min(one.weight, other.weight) > color.weight && flatness(color) < 0.5 * Math.min(flatness(one), flatness(other)) && isMixOf(color, one, other))))
    // The shimmer that JPEG leaves beside an edge is a little of a color near a large one.
    .filter((color) => color.weight / total >= 0.01 || !colors.some((larger) => larger.weight > 10 * color.weight && distance(larger, color) < THIN))
    .map(({ L, a, away, b, weight }) => ({ L, a, b, share: weight / total, spread: away }));

  // Thin lettering has no flat inside: only soft edges that lead to a color which is not there yet.
  const isKnown = (color: PaletteColor) => flat.some((one, i) => distance(one, color) < THIN || flat.some((other, k) => k > i && isMixOf(color, one, other)));
  for (let more = 0; more < 4; more += 1) {
    const rest = cells.filter((cell) => !isKnown(cell)), away = (cell: PaletteColor) => Math.min(...flat.map((one) => distance(one, cell)));
    const farthest = Math.max(...rest.map(away)), ends = rest.filter((cell) => away(cell) > 0.85 * farthest), pixels = ends.reduce((sum, cell) => sum + cell.pixels, 0);
    if (pixels < Math.max(6, 0.0015 * samples.L.length)) break;
    const middle = (of: (cell: PaletteColor) => number) => ends.reduce((sum, cell) => sum + of(cell) * cell.pixels, 0) / pixels;
    flat.push({ L: middle((cell) => cell.L), a: middle((cell) => cell.a), b: middle((cell) => cell.b), share: 0, spread: 0 });
  }
  return flat;
}

/**
 * Whether these are the flat colors of a drawn thing. The colors of a photo are only the middles of its shading: wide, and
 * one beside the other.
 */
export function areDrawn(colors: readonly FlatColor[]): boolean {
  const [ground, ...front] = colors;
  if (!ground || colors.length > 13) return false;
  const share = front.reduce((sum, color) => sum + color.share, 0), spread = share ? front.reduce((sum, color) => sum + color.spread * color.share, 0) / share : 0;
  const beside = colors.reduce((sum, one, i) => sum + colors.slice(i + 1).filter((other) => distance(one, other) < 0.12).length, 0);
  return ground.spread + spread + (0.01 * beside) / colors.length < 0.028;
}

/** The colors a logo is drawn with: its own flat ones, the most different first, then those they serve worst. `ground`, which it stands on, comes on top of `count`. */
export function logoPalette(samples: PaletteSamples, count: number, ground: PaletteColor | null): PaletteColor[] {
  const cells = cellsOf(samples), total = cells.reduce((sum, cell) => sum + cell.weight, 0);
  const own = flatColors(samples).map((color) => ({ ...color, weight: Math.max(0.002, color.share) }));
  const near = ground ? own.findIndex((color) => distance(color, ground) < 1.5 * SAME) : 0;
  const palette: PaletteColor[] = [ground ?? own[0] ?? { L: 0, a: 0, b: 0 }];
  const open = own.filter((_, i) => i !== near);
  const add = (from: readonly (PaletteColor & { weight: number })[]) => {
    const away = (color: PaletteColor) => Math.min(...palette.map((one) => distance(one, color))) ** 2;
    const next = from.reduce((worst, color) => (away(color) * color.weight ** AREA > away(worst) * worst.weight ** AREA ? color : worst));
    palette.push({ L: next.L, a: next.a, b: next.b });
    return next;
  };
  const wanted = count + (ground ? 1 : 0), spare = cells.map((cell) => ({ ...cell, weight: cell.weight / total }));
  while (palette.length < wanted && open.length) open.splice(open.indexOf(add(open) as (typeof open)[number]), 1);
  while (palette.length < wanted && palette.length < spare.length) add(spare);
  return palette;
}

function nearestColor(palette: readonly PaletteColor[], color: PaletteColor): number {
  let near = 0, least = Infinity;
  palette.forEach((one, k) => { const away = distance(one, color); if (away < least) { least = away; near = k; } });
  return near;
}

/** Up to `count` flat colors for a photo as a print: the ones a person would name in it. */
export function printPalette(samples: PaletteSamples, count: number): PaletteColor[] {
  const gathered = new Map<number, PaletteColor & { weight: number }>();
  let total = 0;
  for (let i = 0; i < samples.L.length; i += 1) {
    const L = samples.L[i]!, a = samples.a[i]!, b = samples.b[i]!, weight = samples.weight[i]!;
    const key = (Math.floor(L / CELL) * 256 + Math.floor((HUE * a) / CELL) + 128) * 256 + Math.floor((HUE * b) / CELL) + 128;
    const cell = gathered.get(key) ?? { weight: 0, L: 0, a: 0, b: 0 };
    cell.weight += weight; cell.L += L * weight; cell.a += a * weight; cell.b += b * weight;
    gathered.set(key, cell);
    total += weight;
  }
  const cells = [...gathered.values()].map(({ weight, L, a, b }) => ({ weight: (weight / total) ** AREA, L: L / weight, a: a / weight, b: b / weight }));
  if (cells.length <= count) return cells.map(({ L, a, b }) => ({ L, a, b }));

  // Each next color is the one served worst so far, so that a small accent is never missed.
  const first = cells.reduce((most, cell) => (cell.weight > most.weight ? cell : most));
  const palette: PaletteColor[] = [{ L: first.L, a: first.a, b: first.b }];
  const away = cells.map((cell) => apart(cell.L, cell.a, cell.b, first.L, first.a, first.b));
  while (palette.length < count) {
    let next = 0;
    for (let i = 1; i < cells.length; i += 1) if (away[i]! * cells[i]!.weight > away[next]! * cells[next]!.weight) next = i;
    const { L, a, b } = cells[next]!;
    palette.push({ L, a, b });
    cells.forEach((cell, i) => { away[i] = Math.min(away[i]!, apart(cell.L, cell.a, cell.b, L, a, b)); });
  }

  const owner = new Int32Array(cells.length).fill(-1);
  for (let round = 0; round < ROUNDS; round += 1) {
    let moved = false;
    const sums = palette.map(() => ({ weight: 0, L: 0, a: 0, b: 0 }));
    cells.forEach((cell, i) => {
      const near = nearestPrintColor(palette, cell.L, cell.a, cell.b), sum = sums[near]!;
      if (owner[i] !== near) { owner[i] = near; moved = true; }
      sum.weight += cell.weight; sum.L += cell.L * cell.weight; sum.a += cell.a * cell.weight; sum.b += cell.b * cell.weight;
    });
    sums.forEach((sum, k) => { if (sum.weight > 0) palette[k] = { L: sum.L / sum.weight, a: sum.a / sum.weight, b: sum.b / sum.weight }; });
    if (!moved) break;
  }
  return palette;
}

export function nearestPrintColor(palette: readonly PaletteColor[], L: number, a: number, b: number): number {
  let near = 0, least = Infinity;
  for (let k = 0; k < palette.length; k += 1) {
    const color = palette[k]!, d = apart(L, a, b, color.L, color.a, color.b);
    if (d < least) { least = d; near = k; }
  }
  return near;
}
