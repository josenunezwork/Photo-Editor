import { dilate, erode, labelComponents, squaredDistanceTransform } from '@/lib/marketplace/morphology';
import type { ShownPhoto } from './shownOutline';

/** Lengths as shares of the product's longer side: what is thinner than twice THIN hangs by a thread, STANDS_OUT is how far a scrap reaches. */
const THIN = 0.008, STANDS_OUT = 0.02, ROUND_IT = 0.05;
/** A part this large, as a share of the outline's largest, is the product itself. */
const PART = 0.1;
const BINS = 12;
/** A piece that hangs on the product is ground when this share of it has the ground's colors rather than the product's. */
const GROUND = 0.6;
/** What a person is asked about: a part this small that hangs by a place this narrow and reaches this far out, as shares of the product. */
const NARROW = 0.016, SMALL = 0.03, FAR_OUT = 0.05;
/** Two parts of a product this near to each other have a gap between them that may be the product too. */
const GAP = 0.02;

interface HangingPiece { readonly pixels: readonly number[]; readonly share: number; readonly reach: number; readonly contact: number; readonly ground: number }

interface OutlineParts {
  readonly side: number;
  /** 1 on the product's own solid parts, thin places left out. */
  readonly main: Uint8Array;
  readonly hanging: readonly HangingPiece[];
  /** The narrow places between two parts. */
  readonly gaps: readonly HangingPiece[];
}

function sideOf(mask: Uint8Array, width: number): { side: number; area: number } {
  let x0 = width, x1 = -1, y0 = Infinity, y1 = -1, area = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= 128) { const x = i % width, y = (i - x) / width; area += 1; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { side: area ? Math.max(x1 - x0, y1 - y0) + 1 : 0, area };
}

export function outlineParts({ width, height, rgba }: ShownPhoto, mask: Uint8Array, thin = THIN): OutlineParts {
  const { side, area } = sideOf(mask, width), on = mask.map(v => Number(v >= 128)), r = Math.max(2, Math.round(side * thin));
  const broad = dilate(erode(on, width, height, r), width, height, r + 1).map((v, i) => v & on[i]!), { labels, components } = labelComponents(broad, width, height, 4);
  const most = Math.max(0, ...components.map(c => c.pixels)), own = new Set(components.filter(c => c.pixels >= most * PART).map(c => c.id));
  const main = Uint8Array.from(labels, v => Number(own.has(v))), away = squaredDistanceTransform(main, width, height);
  const rest = labelComponents(on.map((v, i) => Number(v && !main[i])), width, height, 8), pieces = new Map<number, number[]>();
  rest.labels.forEach((v, i) => { if (v) { const p = pieces.get(v); if (p) p.push(i); else pieces.set(v, [i]); } });
  const bin = (i: number) => (Math.floor(rgba[i * 4]! * BINS / 256) * BINS + Math.floor(rgba[i * 4 + 1]! * BINS / 256)) * BINS + Math.floor(rgba[i * 4 + 2]! * BINS / 256);
  const round = Math.max(8, Math.round(side * ROUND_IT));
  const measure = (pixels: readonly number[], least: number): HangingPiece | null => {
    const reach = Math.sqrt(pixels.reduce((far, i) => Math.max(far, away[i]!), 0)) / side;
    if (reach < least) return null;
    let x0 = width, x1 = 0, y0 = height, y1 = 0, contact = 0;
    for (const i of pixels) { const x = i % width, y = (i - x) / width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); contact += Number(away[i]! <= 1); }
    // The colors of the ground and of the product round the piece, each color counted with a little of its neighbors'.
    const tables = [new Float32Array(BINS ** 3), new Float32Array(BINS ** 3)], sums = [0, 0];
    for (let y = Math.max(0, y0 - round); y <= Math.min(height - 1, y1 + round); y += 1) for (let x = Math.max(0, x0 - round); x <= Math.min(width - 1, x1 + round); x += 1) {
      const i = y * width + x, which = main[i] ? 1 : on[i] ? -1 : 0;
      if (which >= 0) { tables[which]![bin(i)]! += 1; sums[which]! += 1; }
    }
    const like = (which: number, b: number) => { let sum = tables[which]![b]! * 2; for (const d of [1, BINS, BINS * BINS]) sum += (tables[which]![b - d] ?? 0) + (tables[which]![b + d] ?? 0); return (sum + 0.5) / (sums[which]! + 1); };
    return { pixels, share: pixels.length / area, reach, contact: contact / side, ground: pixels.reduce((n, i) => n + Number(like(0, bin(i)) > like(1, bin(i))), 0) / pixels.length };
  };
  const hanging = [...pieces.values()].flatMap(pixels => measure(pixels, STANDS_OUT) ?? []), gaps: HangingPiece[] = [];
  if (own.size > 1) {
    const by = Math.max(2, Math.round(side * GAP)), closed = erode(dilate(main, width, height, by), width, height, by);
    const between = labelComponents(closed.map((v, i) => Number(v && !on[i])), width, height, 4), touched = new Map<number, Set<number>>(), found = new Map<number, number[]>();
    between.labels.forEach((v, i) => {
      if (!v) return;
      const p = found.get(v); if (p) p.push(i); else { found.set(v, [i]); touched.set(v, new Set()); }
      for (const j of [i - 1, i + 1, i - width, i + width]) if (main[j]) touched.get(v)!.add(labels[j]!);
    });
    for (const [id, pixels] of found) if (touched.get(id)!.size > 1) gaps.push(measure(pixels, 0)!);
  }
  return { side, main, hanging, gaps };
}

/**
 * An outline without the scraps of ground that hang on it by a thread or lie beside it, and with the narrow gap between two
 * parts closed where the photo goes on in the product's own colors. What a person touched is never given to this.
 * `set`: the finder saw it in a box a person drew, so what stands apart in other colors than the ground is a thing of the set.
 */
export function withoutScraps(photo: ShownPhoto, mask: Uint8Array, set = false): Uint8Array {
  const { hanging, gaps } = outlineParts(photo, mask), out = mask.slice();
  for (const { pixels, contact, ground } of hanging) if (contact === 0 && !set || ground >= GROUND) for (const i of pixels) out[i] = 0;
  for (const { pixels, ground } of gaps) if (ground < 1 - GROUND) for (const i of pixels) out[i] = 255;
  return out;
}

/** The small parts that hang on an outline by a narrow place, and the product's longer side in pixels. */
export function hangingPieces(photo: ShownPhoto, mask: Uint8Array): { readonly side: number; readonly pieces: readonly HangingPiece[] } {
  const { side, hanging } = outlineParts(photo, mask, NARROW);
  return { side, pieces: hanging.filter(({ share, reach }) => share <= SMALL && reach >= FAR_OUT) };
}

/** How much a color is the ground's (0) or the product's (1): `which` says for every place whether it is one, the other or neither (-1). */
export function colorsOf({ rgba }: ShownPhoto, which: (i: number) => number): (of: 0 | 1, i: number) => number {
  const bin = (i: number) => (Math.floor(rgba[i * 4]! * FINE / 256) * FINE + Math.floor(rgba[i * 4 + 1]! * FINE / 256)) * FINE + Math.floor(rgba[i * 4 + 2]! * FINE / 256);
  const tables = [new Float32Array(FINE ** 3), new Float32Array(FINE ** 3)] as const, sums = [1, 1];
  for (let i = 0; i < rgba.length / 4; i += 1) { const of = which(i); if (of >= 0) { tables[of]![bin(i)]! += 1; sums[of]! += 1; } }
  return (of, i) => { const table = tables[of], b = bin(i); let sum = table[b]! * 2; for (const d of [1, FINE, FINE * FINE]) sum += (table[b - d] ?? 0) + (table[b + d] ?? 0); return sum / sums[of]!; };
}
const FINE = 16;
/** The ground beside a product, as a share of its size, and how much of a hole has the ground's colors when the ground shows through it. */
const BESIDE = 0.12, SHOWS_GROUND = 0.3;

/** Holes in an outline, from the size of `least` as a share of it: which places they hold, and the share of each that has the ground's colors. */
export function holesIn(photo: ShownPhoto, mask: Uint8Array, least: number): { readonly labels: ArrayLike<number>; readonly holes: readonly { readonly id: number; readonly pixels: number; readonly ground: number }[] } {
  const { width, height } = photo, on = mask.map(v => Number(v >= 128)), area = on.reduce((sum, v) => sum + v, 0), { labels, components } = labelComponents(on.map(v => 1 - v), width, height, 4);
  const inner = components.filter(c => !c.touchesFrame && c.pixels >= area * least), outer = new Set(components.filter(c => c.touchesFrame).map(c => c.id));
  if (!inner.length) return { labels, holes: [] };
  const edge = dilate(on, width, height, 3), near = dilate(on, width, height, Math.max(6, Math.round(Math.sqrt(area) * BESIDE)));
  const like = colorsOf(photo, i => (on[i] ? 1 : near[i] && !edge[i] && outer.has(labels[i]!) ? 0 : -1)), count = new Map(inner.map(c => [c.id, 0]));
  labels.forEach((id, i) => { const n = count.get(id); if (n !== undefined && like(0, i) > like(1, i)) count.set(id, n + 1); });
  return { labels, holes: inner.map(({ id, pixels }) => ({ id, pixels, ground: count.get(id)! / pixels })) };
}

/** How surely, 0 to 255, the finder sees the product go on in a hole when it looks at the photo from further off. */
const GOES_ON = 33;

/**
 * An outline without the holes that do not show the ground, a flower on a towel, a stamp in a soap, or in which the finder saw
 * a little of the product from further off (`wide`): a dark reflection in a gold jar. A mug's handle stays open.
 */
export function withoutFalseHoles(photo: ShownPhoto, mask: Uint8Array, wide?: Uint8Array): Uint8Array {
  const { labels, holes } = holesIn(photo, mask, 0.0005), seen = new Map(holes.map(({ id }) => [id, 0]));
  wide?.forEach((v, i) => { const sum = seen.get(labels[i]!); if (sum !== undefined) seen.set(labels[i]!, sum + v); });
  const shut = new Set(holes.filter(({ id, pixels, ground }) => ground < SHOWS_GROUND || seen.get(id)! > GOES_ON * pixels).map(({ id }) => id));
  return shut.size ? mask.map((v, i) => (shut.has(labels[i]!) ? 255 : v)) : mask;
}

/** Half the width of the necks a clicked scrap may hang by, as shares of the outline's longer side, the narrowest first; and the most of the outline it is. */
const NECKS = [0.008, 0.016, 0.03, 0.05] as const, MOST_BY_NECK = 0.55;

/**
 * The part of an outline under a click that touches the rest at a neck: parted there, each place going to the solid part
 * nearest along the outline. Null where the click is on the largest part or nothing parts.
 */
export function partByNeck({ width, height }: ShownPhoto, mask: Uint8Array, at: number): Uint8Array | null {
  const on = mask.map(v => Number(v >= 128)), { side, area } = sideOf(mask, width);
  for (const neck of NECKS) {
    const { labels, components } = labelComponents(erode(on, width, height, Math.max(2, Math.round(side * neck))), width, height, 8);
    if (components.length < 2) continue;
    const to = Int32Array.from(labels), line = new Int32Array(area + 1), size = new Map(components.map(({ id }) => [id, 0]));
    let end = 0;
    for (let i = 0; i < to.length; i += 1) if (to[i]) line[end++] = i;
    for (let k = 0; k < end; k += 1) {
      const i = line[k]!, x = i % width;
      size.set(to[i]!, size.get(to[i]!)! + 1);
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) if (on[j] && !to[j]) { to[j] = to[i]!; line[end++] = j; }
    }
    const own = to[at]!, many = size.get(own) ?? 0;
    if (own && many < Math.max(...size.values()) && many <= area * MOST_BY_NECK) return Uint8Array.from(to, v => (v === own ? 255 : 0));
  }
  return null;
}
