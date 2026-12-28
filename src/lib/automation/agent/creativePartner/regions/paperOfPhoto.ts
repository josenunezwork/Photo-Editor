import { linearToSrgbChannel } from '@/lib/color/color';
import { fitBackdrop, LINEAR, type BackdropSurface } from './replacementBackdropSurface';

// The paper a product stands on, read as one lit surface, and what in the photo is not that paper. The set match measures
// products with it and brings one paper to another's color by changing the light on it: nothing is cut out, so a pixel
// taken for the wrong side is a shade off and never a white shred.

type Rgb = readonly [number, number, number];
interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface PhotoPaper {
  readonly width: number;
  readonly height: number;
  readonly surface: BackdropSurface;
  /** 1 where the photo shows something other than paper or a shadow on it. */
  readonly product: Uint8Array;
  /** The product with its openings filled: what a frame's edge cannot reach without crossing a sharp edge. */
  readonly silhouette: Uint8Array;
  /** The silhouette with every hollow in it closed, the same in every photo of a product even where its edge is lost. */
  readonly band: Uint8Array;
  /** `product`, and the sharp edges that belong to it where it is as pale as the paper: a white sole, a white cup. */
  readonly outline: Uint8Array;
}

/** A shadow is the paper with less light: relative to the paper its color stays gray. Past these it is something else. */
const OTHER_TINT = 0.09, OTHER_DARKER = 0.4;
/** So far from paper that no fall of light and no shadow explains it. */
const SURE_TINT = 0.25, SURE_DARKER = 0.3, SURE_LIGHTER = 1.5;

/** How far a pixel is from paper, in the light and the color it has relative to the paper there. */
function against(data: Uint8Array, p: number, r: number, g: number, b: number): { level: number; tint: number } {
  const qr = LINEAR[data[p]!]! / r, qg = LINEAR[data[p + 1]!]! / g, qb = LINEAR[data[p + 2]!]! / b, level = (qr + qg + qb) / 3;
  return { level, tint: level > 0.004 ? Math.hypot(qr / level - 1, qg / level - 1, qb / level - 1) : 0 };
}

/** Drops specks, pieces apart from the product that show nothing but shadow, and small holes; a mug's handle keeps its opening. */
function wholePieces(mask: Uint8Array, noShadow: (i: number) => boolean, width: number, height: number): void {
  const ids = new Int32Array(mask.length), stack = new Int32Array(mask.length);
  for (const wanted of [1, 0]) {
    ids.fill(0);
    const pieces = [{ size: 0, edge: false, own: 0 }];
    for (let start = 0; start < mask.length; start += 1) {
      if (mask[start] !== wanted || ids[start]) continue;
      const piece = { size: 0, edge: false, own: 0 }, id = pieces.push(piece) - 1;
      let top = 0;
      stack[top++] = start; ids[start] = id;
      while (top) {
        const at = stack[--top]!, x = at % width, y = (at - x) / width;
        piece.size += 1; if (wanted && noShadow(at)) piece.own += 1;
        if (!x || !y || x === width - 1 || y === height - 1) piece.edge = true;
        if (x && mask[at - 1] === wanted && !ids[at - 1]) { ids[at - 1] = id; stack[top++] = at - 1; }
        if (x < width - 1 && mask[at + 1] === wanted && !ids[at + 1]) { ids[at + 1] = id; stack[top++] = at + 1; }
        if (y && mask[at - width] === wanted && !ids[at - width]) { ids[at - width] = id; stack[top++] = at - width; }
        if (y < height - 1 && mask[at + width] === wanted && !ids[at + width]) { ids[at + width] = id; stack[top++] = at + width; }
      }
    }
    const largest = Math.max(...pieces.map(piece => piece.size));
    for (let i = 0; i < mask.length; i += 1) {
      const piece = pieces[ids[i]!]!;
      if (ids[i] && (wanted ? piece.size < largest * 0.05 || piece.size < largest && piece.own < piece.size * 0.2 : !piece.edge && piece.size < mask.length * 0.004)) mask[i] = wanted ? 0 : 1;
    }
  }
}

/** The light change from pixel to pixel, as a share of the paper's light, that a soft shadow does not reach. */
const SHARP = 0.05;
/**
 * A pale product on pale paper has an edge fainter than that. It still is one: the light changes within three pixels and
 * hardly beside them, where a shadow goes on changing. Grain makes no line so long.
 */
const FAINT = 0.012, FAINT_BESIDE = 0.5, FAINT_LENGTH = 12;
/** Half the widest gap in an outline, in pixels, that lets nothing of the paper through into a product as pale as it. */
const GAP = 4;
/** Darker edges than this are a contact shadow's; the product's own dark parts are found by their color. */
const PALE = 0.7;
/** An opening shows paper in the light or in the shadow; anything of another color inside the outline is product. */
const OPENING_TINT = 0.025, OPENING_DARKER = 0.6, OPENING_LIGHTER = 1.05;

/** What each pixel is beside the paper, and where the light jumps. */
function besidePaper(data: Uint8Array, surface: BackdropSurface, width: number, height: number) {
  const level = new Float32Array(width * height), tint = new Float32Array(width * height), sharp = new Uint8Array(width * height), roots = new Float32Array(width * height * 3);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    const r = surface.at(x, y, 0), g = surface.at(x, y, 1), b = surface.at(x, y, 2), at = against(data, i * 4, r, g, b);
    level[i] = Math.max(0, at.level); tint[i] = at.tint;
    roots[i * 3] = Math.sqrt(LINEAR[data[i * 4]!]! / r); roots[i * 3 + 1] = Math.sqrt(LINEAR[data[i * 4 + 1]!]! / g); roots[i * 3 + 2] = Math.sqrt(LINEAR[data[i * 4 + 2]!]! / b);
  }
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const i = y * width + x;
    if (Math.hypot(Math.sqrt(level[i + 1]!) - Math.sqrt(level[i - 1]!), Math.sqrt(level[i + width]!) - Math.sqrt(level[i - width]!)) > SHARP) sharp[i] = 1;
  }
  return { level, tint, sharp, roots, edge: withFaintEdges(roots, sharp, width, height) };
}

/** `sharp`, and the faint edges long enough to be an outline: in light, or in color alone where both are equally light. */
function withFaintEdges(roots: Float32Array, sharp: Uint8Array, width: number, height: number): Uint8Array {
  const edge = Uint8Array.from(sharp), steps = new Float32Array(sharp.length), beside = new Int32Array(sharp.length);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const i = y * width + x;
    let xx = 0, yy = 0, xy = 0;
    for (let c = 0; c < 3; c += 1) { const across = roots[(i + 1) * 3 + c]! - roots[(i - 1) * 3 + c]!, down = roots[(i + width) * 3 + c]! - roots[(i - width) * 3 + c]!; xx += across * across; yy += down * down; xy += across * down; }
    steps[i] = Math.sqrt((xx + yy) / 3);
    // The way across the edge that all three channels agree on.
    const way = Math.atan2(2 * xy, xx - yy) / 2;
    beside[i] = Math.round(Math.cos(way) * 3) + Math.round(Math.sin(way) * 3) * width;
  }
  const found = new Uint8Array(sharp.length), seen = new Uint8Array(sharp.length);
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) {
    const i = y * width + x, step = steps[i]!;
    if (!sharp[i] && step >= FAINT && steps[i + beside[i]!]! < step * FAINT_BESIDE && steps[i - beside[i]!]! < step * FAINT_BESIDE) found[i] = 1;
  }
  for (let start = 0; start < found.length; start += 1) {
    if (!found[start] || seen[start]) continue;
    const line = [start]; seen[start] = 1;
    for (let n = 0; n < line.length; n += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const next = line[n]! + dy * width + dx;
      if (found[next] && !seen[next]) { seen[next] = 1; line.push(next); }
    }
    if (line.length >= FAINT_LENGTH) for (const at of line) edge[at] = 1;
  }
  return edge;
}

/** `mask` and all of `more` that hangs together with it over gaps of a pixel. */
function joined(mask: Uint8Array, more: (i: number) => boolean, width: number, height: number): Uint8Array {
  const out = Uint8Array.from(mask), stack: number[] = [];
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) stack.push(i);
  while (stack.length) {
    const at = stack.pop()!, x = at % width, y = (at - x) / width;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
      const nx = x + dx, ny = y + dy, next = ny * width + nx;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && !out[next] && more(next)) { out[next] = 1; stack.push(next); }
    }
  }
  return out;
}

/** Each region of the pixels `inside` accepts, as its list of pixels; neighbors share a side. */
function regions(inside: (i: number) => boolean, from: Iterable<number>, width: number, count: number): number[][] {
  const seen = new Uint8Array(count), out: number[][] = [];
  for (const start of from) {
    if (seen[start] || !inside(start)) continue;
    const list = [start]; seen[start] = 1;
    for (let n = 0; n < list.length; n += 1) {
      const at = list[n]!, x = at % width;
      for (const next of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) if (next >= 0 && next < count && !seen[next] && inside(next)) { seen[next] = 1; list.push(next); }
    }
    out.push(list);
  }
  return out;
}

/** `mask` widened by whole pixels to every side. */
function widened(mask: Uint8Array, by: number, width: number, height: number): Uint8Array {
  const across = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) for (let x = 0, left = 0; x < width + by; x += 1) { if (x < width && mask[y * width + x]) left = 2 * by + 1; if (left > 0) { if (x >= by) across[y * width + x - by] = 1; left -= 1; } }
  for (let x = 0; x < width; x += 1) for (let y = 0, left = 0; y < height + by; y += 1) { if (y < height && across[y * width + x]) left = 2 * by + 1; if (left > 0) { if (y >= by) out[(y - by) * width + x] = 1; left -= 1; } }
  return out;
}

/** The paper's own color and light, with at most a soft shadow on it: a product as pale still has a tint of its own. */
function isBarePaper(list: readonly number[], level: Float32Array, tint: Float32Array): boolean {
  let light = 0, squares = 0, off = 0;
  for (const at of list) { light += level[at]!; squares += level[at]! ** 2; off += tint[at]!; }
  light /= list.length;
  return light > 0.94 && light < 1.03 && off < list.length * 0.008 && squares / list.length - light * light < 0.045 ** 2;
}

/** `list` and what lies up to `steps` pixels round it, up to the next wall. */
function regrown(list: readonly number[], steps: number, wall: Uint8Array, width: number): number[] {
  const seen = new Set(list);
  let rim = list;
  for (let step = 0; step < steps; step += 1) {
    const next: number[] = [];
    for (const at of rim) { const x = at % width; for (const to of [x ? at - 1 : at, x < width - 1 ? at + 1 : at, at - width, at + width]) if (to >= 0 && to < wall.length && !wall[to] && !seen.has(to)) { seen.add(to); next.push(to); } }
    rim = next;
  }
  return [...seen];
}

type Beside = ReturnType<typeof besidePaper>;
function silhouetteOf({ level, tint, edge }: Beside, otherTint: number, width: number, height: number, gap = GAP): Uint8Array {
  const count = width * height, sure = (i: number) => tint[i]! > SURE_TINT || level[i]! < SURE_DARKER || level[i]! > SURE_LIGHTER;
  const wall = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) if (edge[i] || sure(i)) wall[i] = 1;
  // Paper is what the frame's edge reaches on a way wider than any gap in the outline, and what lies close beside that.
  const thick = widened(wall, gap, width, height), frame: number[] = [];
  for (let x = 0; x < width; x += 1) frame.push(x, count - width + x);
  for (let y = 0; y < height; y += 1) frame.push(y * width, y * width + width - 1);
  // Beside the frame the way is narrow because the photo ends there.
  for (const at of frame) { const x = at % width, y = (at - x) / width; for (let k = 0; k <= gap; k += 1) for (const to of [!x ? at + k : x === width - 1 ? at - k : -1, !y ? at + k * width : y === height - 1 ? at - k * width : -1]) if (to >= 0) thick[to] = wall[to]!; }
  const out = new Uint8Array(count).fill(1);
  for (const at of regrown(regions(i => !thick[i], frame, width, count).flat(), gap, wall, width)) out[at] = 0;
  // What only that kept out is paper after all where it looks like nothing else: the space between two ear cups.
  const thin = widened(wall, 1, width, height), open = regions(i => !thin[i], frame, width, count).flat(), reached = new Uint8Array(count);
  for (const at of open) reached[at] = 1;
  for (const list of regions(i => out[i] === 1 && reached[i] === 1, open, width, count)) if (list.length >= count * 0.001 && isBarePaper(list, level, tint)) {
    for (const at of regrown(list, 2, wall, width)) out[at] = 0;
  }
  // Where an outline is soft, the color still says what is product.
  for (let i = 0; i < count; i += 1) if (tint[i]! > otherTint || level[i]! < OTHER_DARKER) out[i] = 1;
  wholePieces(out, i => tint[i]! > otherTint || level[i]! < OTHER_DARKER, width, height);
  return out;
}

/**
 * The product with every hollow in it closed, as if a band were laid round it. Where a product has the very color of its
 * paper a part of it is taken for paper; its corners still show, so the band round them is the same in every photo.
 */
function withBand(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length), corners: (readonly [number, number])[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = mask.subarray(y * width, (y + 1) * width), left = row.indexOf(1);
    if (left >= 0) corners.push([left, y], [row.lastIndexOf(1), y]);
  }
  const side = (sign: 1 | -1) => {
    const line: (readonly [number, number])[] = [];
    for (const next of corners.filter((_, i) => i % 2 === (sign > 0 ? 0 : 1))) {
      while (line.length > 1) { const [ax, ay] = line.at(-2)!, [bx, by] = line.at(-1)!; if (((bx - ax) * (next[1] - ay) - (next[0] - ax) * (by - ay)) * sign < 0) break; line.pop(); }
      line.push(next);
    }
    return line;
  };
  const left = side(1), right = side(-1);
  const at = (line: typeof left, y: number) => { let k = 0; while (k + 2 < line.length && line[k + 1]![1] < y) k += 1; const [ax, ay] = line[k]!, [bx, by] = line[k + 1] ?? line[k]!; return by === ay ? ax : ax + (bx - ax) * (y - ay) / (by - ay); };
  for (const [, y] of corners.filter((_, i) => i % 2 === 0)) out.fill(1, y * width + Math.round(at(left, y)), y * width + Math.round(at(right, y)) + 1);
  return out;
}

/** The middle of the values round each pixel, two to every side. */
function smoothed(values: Float32Array, width: number, height: number): Float32Array {
  const across = new Float32Array(values.length), out = new Float32Array(values.length);
  for (let y = 0; y < height; y += 1) for (let x = 2; x < width - 2; x += 1) { const i = y * width + x; across[i] = (values[i - 2]! + values[i - 1]! + values[i]! + values[i + 1]! + values[i + 2]!) / 5; }
  for (let i = width * 2; i < values.length - width * 2; i += 1) out[i] = (across[i - width * 2]! + across[i - width]! + across[i]! + across[i + width]! + across[i + width * 2]!) / 5;
  return out;
}

/** Within the band paper is as smooth as paper is and has its color; a weave or a breath of color is the product. */
const OWN_TINT = 0.028, OWN_WEAVE = 0.012;
function takeBackBites(silhouette: Uint8Array, band: Uint8Array, { level, tint }: Beside, width: number, height: number): void {
  const colors = smoothed(tint, width, height), means = smoothed(level, width, height), squares = smoothed(level.map(value => value * value), width, height), own = new Float32Array(level.length);
  for (let i = 0; i < own.length; i += 1) if (band[i] && (silhouette[i] || colors[i]! > OWN_TINT || means[i]! > 0.6 && squares[i]! - means[i]! ** 2 > OWN_WEAVE ** 2)) own[i] = 1;
  const most = smoothed(own, width, height);
  for (let i = 0; i < own.length; i += 1) if (band[i] && most[i]! > 0.5) silhouette[i] = 1;
}

/** A run this long, as a share of the product's width, is a shadow's; and how much of the product's height its rows must take up. */
const RUN_LONG = 0.05, RUN_ROWS = 0.03, RUN_TINT = 0.05;
/**
 * The shadow beside a gray product, which is the very color of a shadow: along each row a shadow begins softly and goes on
 * so up to the product's own edge, where a product begins with an edge at once. Only about the foot.
 */
function softRunIn(silhouette: Uint8Array, { level, tint }: Pick<Beside, 'level' | 'tint'>, width: number, height: number): Uint8Array {
  const out = new Uint8Array(silhouette.length), top = Math.floor(silhouette.indexOf(1) / width), foot = Math.floor(silhouette.lastIndexOf(1) / width);
  const from = Array.from({ length: height }, (_, y) => silhouette.subarray(y * width, (y + 1) * width).indexOf(1)), to = from.map((_, y) => silhouette.subarray(y * width, (y + 1) * width).lastIndexOf(1));
  const wide = middle(from.flatMap((x, y) => x < 0 ? [] : [to[y]! - x + 1]));
  for (const way of [1, -1]) {
    const runs: { readonly start: number; readonly length: number }[] = [];
    for (let y = Math.ceil((top + foot) / 2); y <= foot; y += 1) {
      if (from[y]! < 0) continue;
      const start = y * width + (way > 0 ? from[y]! : to[y]!), most = to[y]! - from[y]! + 1;
      let length = 0;
      for (let at = start; length < most && silhouette[at] && tint[at]! < RUN_TINT && level[at]! < 1.02 && Math.abs(Math.sqrt(level[at + 1]!) - Math.sqrt(level[at - 1]!)) <= SHARP; at += way) length += 1;
      if (length >= wide * RUN_LONG) runs.push({ start, length });
    }
    if (runs.length < Math.max(3, (foot - top) * RUN_ROWS)) continue;
    for (const { start, length } of runs) for (let k = 0; k < length; k += 1) out[start + k * way] = 1;
  }
  return out;
}

/** So close to the color of the paper's own shadow, and the rest of the product so far from it, that the two cannot be mixed up. */
const SHADOW_NEAR = 0.022, SHADOW_FAR = 0.05, SHADOW_LEVEL = 0.965, SHADOW_SOFT = 0.6, SHADOW_DARK = 0.8, SHADOW_LEAST = 0.006, RUN_OUT = 8, SHADOW_TOLD = 0.007;
/**
 * The shadow a product throws to one side, where the outline took it along: it hangs on the foot, has the one color this
 * paper has with less light, and runs out softly, where a pale sole or cup ends sharply. Left in, it puts the product
 * aside of its real middle, and stays behind in the old color when the paper gets another.
 */
function castShadow(silhouette: Uint8Array, { level, tint, sharp, roots }: Beside, width: number, height: number): Uint8Array {
  const out = new Uint8Array(silhouette.length);
  // Read over a few pixels on the same side of every edge: a photo's own noise in color is as large as what sets a cup's shade apart from a shadow.
  const sums = [0, 1].map(side => {
    const table = new Float64Array((width + 1) * (height + 1) * 3);
    for (let y = 0, i = 0; y < height; y += 1) for (let x = 0, line = [0, 0, 0]; x < width; x += 1, i += 1) for (let c = 0; c < 3; c += 1) {
      if (silhouette[i] === side && !sharp[i]) line[c]! += roots[i * 3 + c]! ** 2;
      table[((y + 1) * (width + 1) + x + 1) * 3 + c] = table[(y * (width + 1) + x + 1) * 3 + c]! + line[c]!;
    }
    return table;
  });
  let red = 0, green = 0;
  const color = (i: number) => {
    const x = i % width, y = (i - x) / width, table = sums[silhouette[i]!]!, left = Math.max(0, x - 2), right = Math.min(width, x + 3);
    const a = (Math.min(height, y + 3) * (width + 1) + right) * 3, b = a - (right - left) * 3, c = (Math.max(0, y - 2) * (width + 1) + right) * 3, d = c - (right - left) * 3;
    const own = sharp[i] ? 1 : 0, sum = (k: number) => table[a + k]! - table[b + k]! - table[c + k]! + table[d + k]! + own * roots[i * 3 + k]! ** 2;
    const r = sum(0), g = sum(1), mean = Math.max(1e-4, (r + g + sum(2)) / 3);
    red = r / mean - 1; green = g / mean - 1;
  };
  // The paper's own shadow outside the outline says its color: gray beside the paper, unless a channel was too bright for the camera.
  const clear: number[][] = [[], []];
  for (let i = 0; i < silhouette.length; i += 3) if (!silhouette[i] && level[i]! < 0.88 && level[i]! > 0.45 && tint[i]! < 0.16) { color(i); clear[0]!.push(red); clear[1]!.push(green); }
  const [r, g] = clear[0]!.length < 40 ? [0, 0] : clear.map(middle) as [number, number], off = new Float32Array(silhouette.length);
  for (let i = 0; i < off.length; i += 1) if (silhouette[i]) { color(i); off[i] = Math.hypot(red - r, green - g, red - r + green - g) * Math.min(1, level[i]! * 3); }
  let near = SHADOW_NEAR;
  const like = (i: number, lightest = SHADOW_LEVEL, loose = 1) => silhouette[i] === 1 && level[i]! < lightest && off[i]! < near * loose;
  const rest: number[] = [];
  for (let i = 0; i < silhouette.length; i += 2) if (silhouette[i] && !like(i) && !sharp[i]) rest.push(off[i]!);
  if (rest.length < 50 || middle(rest) < SHADOW_FAR) return softRunIn(silhouette, { level, tint }, width, height);
  // The shaded side of a white vase comes close to a cream paper's shadow: there only what is nearer still is shadow. (`middle` sorted them.)
  near = Math.min(SHADOW_NEAR, rest[Math.floor(rest.length * 0.15)]! * 0.45);
  if (near < SHADOW_TOLD) return softRunIn(silhouette, { level, tint }, width, height);
  // It lies about the foot: the pale side of a candle higher up can have the very color of a faint shadow.
  const low = (Math.floor(silhouette.indexOf(1) / width) + Math.floor(silhouette.lastIndexOf(1) / width)) / 2 * width, every = Array.from({ length: silhouette.length }, (_, i) => i);
  const whole = silhouette.reduce((sum, on) => sum + on, 0);
  // Where it runs out it is as light as the paper and says little of its color: so far the way in from the paper may lead over anything smooth and nearly gray.
  const way = new Uint8Array(silhouette.length);
  for (let step = 0, rim: number[] | null = null; step < RUN_OUT; step += 1) {
    const next: number[] = [], enter = (i: number) => { if (silhouette[i] && !way[i] && !sharp[i] && off[i]! < near * 3) { way[i] = 1; next.push(i); } };
    if (rim) for (const at of rim) for (const by of [-width - 1, -width, 1 - width, -1, 1, width - 1, width, width + 1]) enter(at + by);
    else widened(silhouette.map(on => on ? 0 : 1), 1, width, height).forEach((on, i) => { if (on) enter(i); });
    rim = next;
  }
  // Noise would cut it into crumbs, so a piece holds together through what is a little further off, where most of it is sure, or where it runs out softly along a long rim as only a shadow does.
  // Its steep parts cut it into pieces: first the dark ones, then what runs out as softly right beside them.
  for (let pass = 0; pass < 3; pass += 1) {
    const beside = widened(out, 5, width, height), found: number[][] = [];
    for (const list of regions(i => i > low && !out[i] && like(i, pass ? 1.03 : SHADOW_LEVEL, 1.7) && !sharp[i], every, width, silhouette.length)) {
      let rim = 0, soft = 0, dark = 0, touching = 0, sure = 0;
      for (const at of list) {
        if (level[at]! < SHADOW_DARK) dark += 1;
        if (beside[at]) touching += 1;
        if (off[at]! < near) sure += 1;
        const x = at % width;
        for (const by of [x > 3 ? -1 : 0, x < width - 4 ? 1 : 0, -width, width]) if (by && (silhouette[at + by] !== 1 || out[at + by] || way[at + by] && !like(at + by, SHADOW_LEVEL, 1.7))) {
          rim += 1; if (!sharp[at + by]) soft += 1;
          break;
        }
      }
      if ((dark >= list.length * 0.1 && list.length > whole * SHADOW_LEAST || touching) && (rim >= 4 || touching) && rim * rim > list.length * (dark > list.length * 0.9 ? 0.1 : 0.3) && soft > rim * SHADOW_SOFT && sure > list.length * (rim * rim > list.length * 5 ? 0.15 : 0.5)) found.push(list);
    }
    if (!pass && !found.length) return softRunIn(silhouette, { level, tint }, width, height);
    for (const list of found) for (const at of list) out[at] = 1;
    // Its steep sides, and the slivers close beside it.
    const close = widened(out, 3, width, height), about = widened(out, 12, width, height);
    for (let i = 0; i < out.length; i += 1) if ((close[i] || about[i] && (sharp[i] || way[i] && level[i]! < SHADOW_LEVEL)) && i > low && silhouette[i] && level[i]! < 1.03 && off[i]! < near * (way[i] ? 3 : 1.5)) out[i] = 1;
  }
  // A shadow lies beside the product: what only looks like it between the product's left and right edge, as in the ribs of a vase, is the product's.
  const body = regions(at => silhouette[at] === 1 && !out[at], every, width, silhouette.length).reduce<number[]>((a, b) => b.length > a.length ? b : a, []);
  const from = new Int32Array(height).fill(width), to = new Int32Array(height).fill(-1);
  for (const at of body) { const x = at % width, y = (at - x) / width; from[y] = Math.min(from[y]!, x); to[y] = Math.max(to[y]!, x); }
  for (let i = 0; i < out.length; i += 1) { const x = i % width, y = (i - x) / width; if (out[i] && x > from[y]! && x < to[y]!) out[i] = 0; }
  return out;
}

/** The share of a product further than this in color, or darker, than its paper: a red mug is, a cream lampshade on tinted paper is not. */
function shareOf(silhouette: Uint8Array, { level, tint }: Beside, otherTint: number, darker: number): number {
  let inside = 0, strong = 0;
  for (let i = 0; i < silhouette.length; i += 1) if (silhouette[i]) { inside += 1; if (tint[i]! > otherTint || level[i]! < darker) strong += 1; }
  return strong / Math.max(1, inside);
}

export function middle(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
}

export const SEGMENTS_PER_SIDE = 6;
const QUIET_DEVIATION = 7;
/** The color of each stretch of the frame's edge that shows one thing. Their middle is the paper `paperOfPhoto` starts from. */
export function quietPatches({ width, height, data }: Pixels): { rgb: Rgb; side: number }[] {
  const depth = Math.max(2, Math.round(Math.min(width, height) * 0.015));
  const patches: { rgb: Rgb; side: number }[] = [];
  const read = (side: number, x0: number, y0: number, x1: number, y1: number) => {
    const channels: [number[], number[], number[]] = [[], [], []];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = (y * width + x) * 4;
      channels[0].push(data[p]!); channels[1].push(data[p + 1]!); channels[2].push(data[p + 2]!);
    }
    const rgb = channels.map(middle) as [number, number, number];
    const quiet = channels.every((values, c) => middle(values.map(value => Math.abs(value - rgb[c]!))) <= QUIET_DEVIATION
      // An edge crossing the patch leaves both halves quiet around the median; its far tail does not.
      && values[Math.floor(values.length * 0.94)]! - values[Math.floor(values.length * 0.06)]! <= QUIET_DEVIATION * 4);
    if (quiet) patches.push({ rgb, side });
  };
  for (let i = 0; i < SEGMENTS_PER_SIDE; i++) {
    const x0 = Math.floor(i * width / SEGMENTS_PER_SIDE), x1 = Math.floor((i + 1) * width / SEGMENTS_PER_SIDE);
    const y0 = Math.floor(i * height / SEGMENTS_PER_SIDE), y1 = Math.floor((i + 1) * height / SEGMENTS_PER_SIDE);
    read(0, x0, 0, x1, depth); read(1, x0, height - depth, x1, height);
    read(2, 0, y0, depth, y1); read(3, width - depth, y0, width, y1);
  }
  return patches;
}

/** The paper of a photo already reduced to a few hundred pixels, or null where there is no one smooth, light paper. */
export function paperOfPhoto({ width, height, data }: Pixels, edge: Rgb): PhotoPaper | null {
  const loose = new Uint8Array(width * height), [r, g, b] = [LINEAR[Math.round(edge[0])]!, LINEAR[Math.round(edge[1])]!, LINEAR[Math.round(edge[2])]!];
  // First against the edge's one color, loosely, as light may fall off over the paper; then against the fitted surface.
  for (let i = 0; i < loose.length; i += 1) { const { level, tint } = against(data, i * 4, r, g, b); loose[i] = tint > 0.16 || level > 1.9 || level < 0.35 ? 1 : 0; }
  // Paper too bright for the camera in one channel throws a shadow of another color than its own.
  const otherTint = Math.max(...edge) >= 250 && Math.min(...edge) < 243 ? 0.18 : OTHER_TINT;
  // A gray product on gray paper is no other color than a shadow's, but it has an edge all round.
  const enclosed = silhouetteOf(besidePaper(data, { at: (_x, _y, c) => [r, g, b][c]!, noise: 0 }, width, height), otherTint, width, height);
  let surface = fitBackdrop(width, height, data, loose.map((on, i) => on || enclosed[i]!));
  if (!surface) return null;
  let beside = besidePaper(data, surface, width, height), silhouette = silhouetteOf(beside, otherTint, width, height);
  surface = fitBackdrop(width, height, data, silhouette);
  if (!surface) return null;
  beside = besidePaper(data, surface, width, height);
  // A strongly colored product shows by its color, so its outline needs no faint edges and no gaps closed: that would only
  // take the shadow beside it along.
  silhouette = silhouetteOf(beside, otherTint, width, height);
  const colorful = shareOf(silhouette, beside, SURE_TINT, SURE_DARKER) > 0.5, strong = shareOf(silhouette, beside, 0.6, 0.15) > 0.58;
  if (strong) { beside.edge = beside.sharp; silhouette = silhouetteOf(beside, otherTint, width, height, 1); }
  const shadow = castShadow(silhouette, beside, width, height);
  const unshadowed = () => { for (let i = 0; i < shadow.length; i += 1) if (shadow[i]) silhouette[i] = 0; };
  if (shadow.includes(1)) { unshadowed(); wholePieces(silhouette, () => true, width, height); }
  const band = withBand(silhouette, width, height);
  if (!strong) takeBackBites(silhouette, band, beside, width, height);
  unshadowed();
  wholePieces(silhouette, () => true, width, height);
  const { level, tint, sharp, edge: edges } = beside, product = Uint8Array.from(silhouette), every = Array.from({ length: product.length }, (_, i) => i);
  const rim = widened(silhouette.map(on => on ? 0 : 1), GAP, width, height), thick = widened(edges, GAP, width, height);
  for (const list of regions(i => silhouette[i] === 1 && !sharp[i] && tint[i]! <= otherTint && level[i]! >= OTHER_DARKER, every, width, product.length)) {
    if (list.length < product.length * 0.001) continue;
    let light = 0, off = 0, bare = 0, beside = 0;
    for (const at of list) { light += level[at]! / list.length; off += tint[at]! / list.length; if (tint[at]! < 0.012 && level[at]! > 0.96 && level[at]! < 1.02) bare += 1; beside += rim[at]!; }
    // Paper in a shadow looks like a pale product in its own; where the rest is strongly colored it can only be paper,
    // unless it lies along the outline as a white sole does.
    if (isBarePaper(list, level, tint) || colorful && beside < list.length * 0.1 && off < OPENING_TINT && light > OPENING_DARKER && light < OPENING_LIGHTER) for (const at of list) product[at] = 0;
    // Where the edge between them has gaps, most of an opening still lies apart from the product.
    else if (bare > list.length * 0.5) {
      const own = new Set(list);
      for (const apart of regions(i => own.has(i) && !thick[i], list, width, product.length)) if (apart.length > list.length * 0.2 && isBarePaper(apart, level, tint)) for (const at of regrown(apart, GAP, edges, width)) product[at] = 0;
    }
  }
  // The shadow's own rim is no edge of the product.
  const fringe = widened(shadow, 4, width, height);
  // The product as the paper's color tells it apart, with the pale edges that hang on it; a faint one past the band is its shadow's.
  const apart = product.map((on, i) => on && (tint[i]! > otherTint || level[i]! < OTHER_DARKER || level[i]! > 1.1 || level[i]! > PALE && !sharp[i]) ? 1 : 0);
  return { width, height, surface, product, silhouette, band, outline: joined(apart, i => edges[i] === 1 && (!fringe[i] || silhouette[i] === 1) && level[i]! > PALE && (strong || band[i] === 1), width, height) };
}

/** `product` widened (+) or narrowed (-) by whole pixels, as shares of 0 to 1 that run over one pixel. */
function grown({ product, width, height }: PhotoPaper, by: number): Float32Array {
  const across = new Float32Array(product.length), out = new Float32Array(product.length), reach = Math.abs(by), pick = by > 0 ? Math.max : Math.min;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let value = product[y * width + x]!;
    for (let k = -reach; k <= reach; k += 1) value = pick(value, product[y * width + Math.max(0, Math.min(width - 1, x + k))]!);
    across[y * width + x] = value;
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let value = across[y * width + x]!;
    for (let k = -reach; k <= reach; k += 1) value = pick(value, across[Math.max(0, Math.min(height - 1, y + k)) * width + x]!);
    out[y * width + x] = value;
  }
  return out;
}

/** How far inside an outline, in pixels of the small picture, a rim of bare paper is looked for. */
const RIM = 3;
const BYTE = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(linearToSrgbChannel(i / 4096) * 255));
const ramp = (value: number, from: number, to: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * Lights the paper of a photo so that it has the one color `to` everywhere, shadows and all. The product keeps its light and
 * color, and its rim follows by how much paper each of its pixels shows. `small` is the photo's paper at a few hundred pixels.
 */
export function relightPaper(rgba: Uint8Array, { width, height }: { readonly width: number; readonly height: number }, small: PhotoPaper, to: Rgb): Uint8Array {
  const out = new Uint8Array(rgba.length), target = to.map(channel => LINEAR[Math.round(channel)]!) as [number, number, number], { surface } = small;
  const outer = grown(small, 2), inner = grown(small, -1), core = grown(small, -RIM), kx = small.width / width, ky = small.height / height;
  // Where each column reads the small picture, and between which two of its pixels.
  const at = new Int32Array(width), next = new Int32Array(width), between = new Float32Array(width);
  for (let x = 0; x < width; x += 1) { const u = Math.max(0, Math.min(small.width - 1, (x + 0.5) * kx - 0.5)); at[x] = Math.floor(u); next[x] = Math.min(small.width - 1, at[x]! + 1); between[x] = u - at[x]!; }
  // How much more light each spot of a row of paper needs, and the product's share there: wider by a little, and narrower.
  const gain = new Float32Array(small.width * 3), paper = new Float32Array(small.width * 3), wide = new Float32Array(small.width), tight = new Float32Array(small.width), deep = new Float32Array(small.width);
  for (let y = 0, p = 0; y < height; y += 1) {
    const v = Math.max(0, Math.min(small.height - 1, (y + 0.5) * ky - 0.5)), y0 = Math.floor(v) * small.width, y1 = Math.min(small.height - 1, Math.floor(v) + 1) * small.width, fy = v - Math.floor(v);
    for (let x = 0; x < small.width; x += 1) {
      for (let c = 0; c < 3; c += 1) { paper[x * 3 + c] = surface.at(x, v, c); gain[x * 3 + c] = target[c]! / paper[x * 3 + c]!; }
      deep[x] = core[y0 + x]! * (1 - fy) + core[y1 + x]! * fy;
      wide[x] = outer[y0 + x]! * (1 - fy) + outer[y1 + x]! * fy; tight[x] = inner[y0 + x]! * (1 - fy) + inner[y1 + x]! * fy;
    }
    for (let x = 0; x < width; x += 1, p += 4) {
      const i = at[x]!, j = next[x]!, f = between[x]!, near = wide[i]! * (1 - f) + wide[j]! * f, within = tight[i]! * (1 - f) + tight[j]! * f, middle = deep[i]! * (1 - f) + deep[j]! * f;
      out[p + 3] = rgba[p + 3]!;
      if (middle >= 1) { out[p] = rgba[p]!; out[p + 1] = rgba[p + 1]!; out[p + 2] = rgba[p + 2]!; continue; }
      let share = 1;
      if (near > 0) {
        const { level, tint } = against(rgba, p, paper[i * 3]! * (1 - f) + paper[j * 3]! * f, paper[i * 3 + 1]! * (1 - f) + paper[j * 3 + 1]! * f, paper[i * 3 + 2]! * (1 - f) + paper[j * 3 + 2]! * f);
        const asPaper = (1 - ramp(tint, 0.035, 0.2)) * ramp(level, 0.2, 0.5) * (1 - ramp(level, 1.08, 1.3));
        // An outline runs a little wide of the product: just inside it, what is bare paper to the eye is lit along.
        const bare = (1 - ramp(tint, 0.012, 0.03)) * (1 - ramp(Math.abs(level - 1), 0.03, 0.08));
        share = 1 - near + near * Math.max((1 - within) * asPaper, (1 - middle) * bare);
      }
      // Half a step of scatter: a smooth change of light over an even paper would show as bands.
      const scatter = ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0) % 256 / 256;
      for (let c = 0; c < 3; c += 1) out[p + c] = BYTE[Math.max(0, Math.min(4096, LINEAR[rgba[p + c]!]! * (1 + share * (gain[i * 3 + c]! * (1 - f) + gain[j * 3 + c]! * f - 1)) * 4096 + scatter | 0))]!;
    }
  }
  return out;
}
