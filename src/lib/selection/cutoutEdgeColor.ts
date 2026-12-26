import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { documentSelectionToSource, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';

// A cut-out's edge is photographed against its old background: the outermost pixels are a mix of both, and on a new
// background they show as a line of the old wall. The batches unmix that while they lay the new background
// (`decontaminateSubjectForeground`); this gives the thing's own colors alone, for a mask or a cut layer that keeps its shape.

/** From these shares on a pixel is wholly the thing's, or wholly the background's. */
const SOLID = 247, CLEAR = 8;
/** Below this share a spot inside the thing is a gap in it, as between curls. A fainter one is the finder's doubt: the color there is the thing's. */
const GAP = 128;
/** How many pixels deep the old background reaches into the thing, by the photo's shorter side. */
const DEPTH_MIN = 3, DEPTH_MAX = 6, SIDE_PER_DEPTH = 800;
/** Thing and background nearer to each other than this, squared in linear light, need no unmixing and allow none. */
const SAME_COLOR = 0.0025;
/** How far off the line between both colors a pixel may lie, as a share of its length, before it is a color of its own. */
const OFF_LINE = 0.34;
/** Against a much brighter backdrop, bounced light warms or cools the rim further off the 1D line. */
const OFF_LINE_BRIGHT_BG = 0.48;
/** Below this share of the thing at the inner end of the rim, the thing itself is that color there: a pale trim, not a leftover. */
const OWN_RIM = 0.6;

/** An edge pixel is at most this much lighter or darker than the thing behind it. */
const MOST_SHADING = 1.6;

const DIRECTIONS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));

/** Straight sRGB RGBA, row by row from the top, and how much of each pixel the cut-out keeps, 0 to 255. */
export interface CutoutEdgePhoto {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly kept: Uint8Array;
}

/** The pixels whose color was partly the old background's, by index, and their own color in linear light, three values each. */
interface CutoutEdgeColors {
  readonly at: Int32Array;
  readonly rgb: Float32Array;
}

/**
 * Sparse BFS over soft-rim pixels only (`softAt`): propagates the nearest seed's sRGB bytes across wide soft rims
 * (hair, fur, bokeh) using O(softAt.length) memory instead of full-frame typed arrays, keeping 24 MP cutouts under a
 * few megabytes.
 */
function buildSoftIndex(softAt: readonly number[]): { readonly keys: Int32Array; readonly vals: Int32Array; readonly mask: number } {
  let cap = 16;
  while (cap < softAt.length * 2) cap <<= 1;
  const mask = cap - 1;
  const keys = new Int32Array(cap).fill(-1);
  const vals = new Int32Array(cap);
  for (let s = 0; s < softAt.length; s += 1) {
    let slot = Math.imul(softAt[s]!, 2654435761) & mask;
    while (keys[slot] !== -1) slot = (slot + 1) & mask;
    keys[slot] = softAt[s]!;
    vals[slot] = s;
  }
  return { keys, vals, mask };
}

function lookupSoftIndex(table: { readonly keys: Int32Array; readonly vals: Int32Array; readonly mask: number }, at: number): number {
  let slot = Math.imul(at, 2654435761) & table.mask;
  while (true) {
    const k = table.keys[slot]!;
    if (k === at) return table.vals[slot]!;
    if (k === -1) return -1;
    slot = (slot + 1) & table.mask;
  }
}

function propagateSoftSide(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  softAt: readonly number[],
  table: { readonly keys: Int32Array; readonly vals: Int32Array; readonly mask: number },
  isSeed: (at: number) => boolean,
  maxSteps: number,
  dist: Uint16Array,
  queue: Int32Array,
): { readonly rgb: Uint8Array; readonly has: Uint8Array } {
  const count = softAt.length;
  const rgb = new Uint8Array(count * 3);
  const has = new Uint8Array(count);
  if (maxSteps < 1 || count === 0) return { rgb, has };
  dist.fill(0);
  let head = 0, tail = 0;
  for (let s = 0; s < count; s += 1) {
    const at = softAt[s]!;
    const x = at % width, y = (at - x) / width;
    let seed = -1;
    if (y > 0 && isSeed(at - width) && rgba[(at - width) * 4 + 3]! !== 0) seed = at - width;
    else if (x > 0 && isSeed(at - 1) && rgba[(at - 1) * 4 + 3]! !== 0) seed = at - 1;
    else if (x + 1 < width && isSeed(at + 1) && rgba[(at + 1) * 4 + 3]! !== 0) seed = at + 1;
    else if (y + 1 < height && isSeed(at + width) && rgba[(at + width) * 4 + 3]! !== 0) seed = at + width;
    if (seed < 0) continue;
    has[s] = 1;
    dist[s] = 1;
    rgb[s * 3] = rgba[seed * 4]!;
    rgb[s * 3 + 1] = rgba[seed * 4 + 1]!;
    rgb[s * 3 + 2] = rgba[seed * 4 + 2]!;
    queue[tail++] = s;
  }
  while (head < tail) {
    const s = queue[head++]!, d = dist[s]!;
    if (d >= maxSteps) continue;
    const at = softAt[s]!, x = at % width, y = (at - x) / width;
    const r = rgb[s * 3]!, g = rgb[s * 3 + 1]!, b = rgb[s * 3 + 2]!;
    for (const next of [x > 0 ? at - 1 : -1, x + 1 < width ? at + 1 : -1, y > 0 ? at - width : -1, y + 1 < height ? at + width : -1]) {
      if (next < 0) continue;
      const ns = lookupSoftIndex(table, next);
      if (ns < 0 || has[ns]) continue;
      has[ns] = 1;
      dist[ns] = d + 1;
      rgb[ns * 3] = r;
      rgb[ns * 3 + 1] = g;
      rgb[ns * 3 + 2] = b;
      queue[tail++] = ns;
    }
  }
  return { rgb, has };
}

/** What each edge pixel of a cut-out looks like without the old background in it, or null when nothing is mixed in. */
function cutoutEdgeColors({ width, height, rgba, kept }: CutoutEdgePhoto): CutoutEdgeColors | null {
  const depths = Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, Math.round(Math.min(width, height) / SIDE_PER_DEPTH) + 2));
  const { rim, depth } = findRim(kept, width, height, depths);
  if (rim.length === 0) return null;
  const count = rim.length;
  const share = new Float32Array(count).fill(-1), change = new Float32Array(count * 3);
  const slot = new Map<number, number>();
  // Which of the rim's pixels could be told (1) and which could not (-1).
  const told = new Int8Array(kept.length);
  const softAt: number[] = [];
  const softSlotByRim = new Int32Array(count).fill(-1);
  let needSoftFallback = false;

  const found: number[] = [], colors: number[] = [];
  for (let n = 0; n < count; n += 1) {
    const at = rim[n]!;
    const isSoft = kept[at]! < SOLID;
    if (isSoft) { softSlotByRim[n] = softAt.length; softAt.push(at); }
    if (rgba[at * 4 + 3]! === 0) continue;
    const mix = unmix(rgba, kept, depth, width, height, at, isSoft ? depths * 3 + 6 : depths * 2 + 5);
    if (mix) {
      told[at] = 1;
      share[n] = mix.share;
      change.set(mix.change, n * 3);
      if (depth[at] === depths) slot.set(at, n);
      if (isSoft && mix.share >= 0.98) needSoftFallback = true;
    } else {
      told[at] = -1;
      if (isSoft) needSoftFallback = true;
    }
  }
  // Propagate nearest solid foreground and clean background across wide soft rims (hair, fur, bokeh) only when needed.
  let nearFg: { readonly rgb: Uint8Array; readonly has: Uint8Array } | null = null;
  let nearBg: { readonly rgb: Uint8Array; readonly has: Uint8Array } | null = null;
  if (needSoftFallback && softAt.length > 0) {
    const maxProp = Math.min(48, Math.max(20, depths * 6));
    const table = buildSoftIndex(softAt);
    const dist = new Uint16Array(softAt.length);
    const queue = new Int32Array(softAt.length);
    nearFg = propagateSoftSide(rgba, width, height, softAt, table, (at) => depth[at] === 255 && kept[at]! >= SOLID, maxProp, dist, queue);
    nearBg = propagateSoftSide(rgba, width, height, softAt, table, (at) => kept[at]! <= CLEAR, maxProp, dist, queue);
  }
  for (let n = 0; n < count; n += 1) {
    const at = rim[n]!, mine = share[n]!;
    const isSoft = kept[at]! < SOLID;
    if (isSoft) {
      if (rgba[at * 4 + 3]! === 0) continue;
      // Semi-transparent pixels (hair, fur, bokeh, anti-aliased edge) physically contain (1 - alpha) of old background.
      const alpha = kept[at]! / 255;
      const cr = LINEAR[rgba[at * 4]!]!, cg = LINEAR[rgba[at * 4 + 1]!]!, cb = LINEAR[rgba[at * 4 + 2]!]!;
      if (mine >= 0 && mine < 0.98) {
        found.push(at);
        for (let channel = 0; channel < 3; channel += 1) {
          colors.push(Math.min(1, Math.max(0, LINEAR[rgba[at * 4 + channel]!]! + change[n * 3 + channel]!)));
        }
        continue;
      }
      const s = softSlotByRim[n]!;
      if (s >= 0 && nearFg?.has[s] && nearBg?.has[s]) {
        const fr = LINEAR[nearFg.rgb[s * 3]!]!, fg = LINEAR[nearFg.rgb[s * 3 + 1]!]!, fb = LINEAR[nearFg.rgb[s * 3 + 2]!]!;
        const br = LINEAR[nearBg.rgb[s * 3]!]!, bg = LINEAR[nearBg.rgb[s * 3 + 1]!]!, bb = LINEAR[nearBg.rgb[s * 3 + 2]!]!;
        const sep = (fr - br) ** 2 + (fg - bg) ** 2 + (fb - bb) ** 2;
        if (sep >= SAME_COLOR) {
          // Exact linear unmix blended toward nearest pure foreground as alpha gets small (avoids noise blow-up).
          const trust = alpha * alpha;
          const invA = 1 / Math.max(0.15, alpha);
          const ur = Math.min(1, Math.max(0, (cr - (1 - alpha) * br) * invA));
          const ug = Math.min(1, Math.max(0, (cg - (1 - alpha) * bg) * invA));
          const ub = Math.min(1, Math.max(0, (cb - (1 - alpha) * bb) * invA));
          const uLight = lightness([ur, ug, ub]), fLight = Math.max(1e-4, lightness([fr, fg, fb]));
          const scale = Math.min(MOST_SHADING, Math.max(1 / MOST_SHADING, uLight / fLight));
          const ar = fr * scale, ag = fg * scale, ab = fb * scale;
          found.push(at);
          colors.push(
            Math.min(1, Math.max(0, ar + trust * (ur - ar))),
            Math.min(1, Math.max(0, ag + trust * (ug - ag))),
            Math.min(1, Math.max(0, ab + trust * (ub - ab))),
          );
        }
      }
      continue;
    }
    if (mine < 0 || mine >= 0.98 || standsAlone(told, at, width) || isOwnRim(slot, share, at, width, depths + 2)) continue;
    const much = Math.min(1, (depths + 1 - depth[at]!) / (depths - 1));
    found.push(at);
    for (let channel = 0; channel < 3; channel += 1) {
      colors.push(Math.min(1, Math.max(0, LINEAR[rgba[at * 4 + channel]!]! + much * change[n * 3 + channel]!)));
    }
  }
  return found.length > 0 ? { at: Int32Array.from(found), rgb: Float32Array.from(colors) } : null;
}

/** A square of a layer with its new pixels, straight sRGB RGBA from the top, as `applyImageRegion` takes them in replace mode. */
export interface CutoutEdgeTile {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly pixels: Uint8Array;
}

/** Small, so that Undo keeps only what lies along the edge. */
const TILE = 128;

/** The parts of a photo's layer that change when the old background is taken out of a cut-out's edge; none when it left no color. */
export function cutoutEdgeTiles(photo: CutoutEdgePhoto): CutoutEdgeTile[] {
  const { width, height, rgba } = photo, colors = cutoutEdgeColors(photo), tiles = new Map<number, CutoutEdgeTile>();
  colors?.at.forEach((at, n) => {
    const x = at % width, y = (at - x) / width, column = Math.floor(x / TILE), row = Math.floor(y / TILE);
    const key = row * width + column;
    let tile = tiles.get(key);
    if (!tile) {
      const rect = { x: column * TILE, y: row * TILE, w: Math.min(TILE, width - column * TILE), h: Math.min(TILE, height - row * TILE) };
      const pixels = new Uint8Array(rect.w * rect.h * 4);
      for (let line = 0; line < rect.h; line += 1) {
        const from = ((rect.y + line) * width + rect.x) * 4;
        pixels.set(rgba.subarray(from, from + rect.w * 4), line * rect.w * 4);
      }
      tiles.set(key, tile = { rect, pixels });
    }
    const to = ((y - tile.rect.y) * tile.rect.w + x - tile.rect.x) * 4;
    for (let channel = 0; channel < 3; channel += 1) tile.pixels[to + channel] = Math.round(linearToSrgbChannel(colors.rgb[n * 3 + channel]!) * 255);
  });
  return [...tiles.values()];
}

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** A layer's own picture and what stays of it: its mask, or a selection of the document `layer` lies in. Plain data, which a worker can take. */
export interface CutoutEdgeJob {
  readonly photo: Pixels;
  readonly kept: { readonly mask: Pixels } | { readonly subject: Selection; readonly layer: RasterLayerGeometry };
  /** What stays goes on a layer of its own, where the rest of each square is clear. */
  readonly alone?: boolean;
}

/** How much of each of the photo's pixels stays, 0 to 255, or null when that is told for another size. */
function keptOf({ kept, photo: { height, width } }: CutoutEdgeJob): Uint8Array | null {
  const bytes = new Uint8Array(width * height);
  if ('mask' in kept) {
    const { mask } = kept;
    if (mask.width !== width || mask.height !== height) return null;
    for (let at = 0; at < bytes.length; at += 1) bytes[at] = mask.data[at * 4]!;
    return bytes;
  }
  const coverage = documentSelectionToSource(kept.subject, kept.layer);
  if (coverage.width !== width || coverage.height !== height) return null;
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = Math.round(coverage.data[at]! * 255);
  return bytes;
}

/** `cutoutEdgeTiles` for a layer as it is stored: some 0.2 s for 4 megapixels, so it belongs in a worker. */
export function cutoutEdge(job: CutoutEdgeJob): CutoutEdgeTile[] {
  const { alone, photo: { data: rgba, height, width } } = job, kept = keptOf(job);
  const tiles = kept ? cutoutEdgeTiles({ width, height, rgba, kept }) : [];
  if (alone && kept) for (const { pixels, rect } of tiles) {
    for (let y = 0; y < rect.h; y += 1) {
      for (let x = 0; x < rect.w; x += 1) {
        const alpha = (y * rect.w + x) * 4 + 3;
        pixels[alpha] = Math.round(pixels[alpha]! * kept[(rect.y + y) * width + rect.x + x]! / 255);
      }
    }
  }
  return tiles;
}

/** The kept pixels within `depths` of the outside, and how deep each one lies: 0 outside, 255 beyond the rim. */
function findRim(kept: Uint8Array, width: number, height: number, depths: number): { rim: number[]; depth: Uint8Array } {
  const depth = new Uint8Array(kept.length).fill(255);
  for (let at = 0; at < kept.length; at += 1) if (kept[at]! <= CLEAR) depth[at] = 0;
  const rim: number[] = [];
  let from: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0, at = y * width; x < width; x += 1, at += 1) {
      if (depth[at] === 0) continue;
      const beside = (x > 0 && depth[at - 1] === 0) || (x < width - 1 && depth[at + 1] === 0)
        || (y > 0 && depth[at - width] === 0) || (y < height - 1 && depth[at + width] === 0);
      if (beside || kept[at]! < GAP) { depth[at] = 1; from.push(at); }
    }
  }
  const spread = (at: number, corners: boolean, take: (beside: number) => void) => {
    const x = at % width;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const beside = at + dy * width + dx;
      if ((corners || dx === 0 || dy === 0) && x + dx >= 0 && x + dx < width && beside >= 0 && beside < kept.length && depth[beside] === 255) take(beside);
    }
  };
  // A soft edge is all outside, however wide it is.
  for (let n = 0; n < from.length; n += 1) {
    if (kept[from[n]!]! < SOLID) spread(from[n]!, true, (beside) => { if (kept[beside]! < SOLID) { depth[beside] = 1; from.push(beside); } });
  }
  for (let deep = 1; deep <= depths; deep += 1) {
    const next: number[] = [];
    for (const at of from) {
      rim.push(at);
      // Every other step also goes over the corners, which keeps the rim about round.
      if (deep < depths) spread(at, deep % 2 === 0, (beside) => { depth[beside] = deep + 1; next.push(beside); });
    }
    from = next;
  }
  return { rim, depth };
}

const lightness = ([r = 0, g = 0, b = 0]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** How much of a pixel is the thing's own color, and what has to be added to leave only that; null where it cannot be told. */
function unmix(rgba: Uint8Array | Uint8ClampedArray, kept: Uint8Array, depth: Uint8Array, width: number, height: number, at: number, reach: number) {
  const x = at % width, y = (at - x) / width;
  const thing = [0, 0, 0, 0], behind = [0, 0, 0, 0];
  const add = (sum: number[], from: number, weight: number) => {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += LINEAR[rgba[from * 4 + channel]!]! * weight;
    sum[3]! += weight;
  };
  for (const [dx, dy] of DIRECTIONS) {
    const long = Math.hypot(dx, dy);
    let inside = 0, outside = 0;
    for (let step = 1; step * long <= reach && (inside === 0 || outside === 0); step += 1) {
      const nx = x + dx * step, ny = y + dy * step;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
      const next = ny * width + nx;
      if (rgba[next * 4 + 3] === 0) continue;
      const weight = 1 / (step * long) ** 2;
      if (depth[next] === 255 && inside === 0) { add(thing, next, weight); inside = 1; }
      // The first pixel outside is often a mix itself.
      else if (kept[next]! <= CLEAR) { if (outside === 0) outside = -1; else { add(behind, next, weight); outside = 1; } }
    }
  }
  if (thing[3] === 0 || behind[3] === 0) return null;
  const line = [0, 0, 0], off = [0, 0, 0];
  let length = 0, along = 0;
  for (let channel = 0; channel < 3; channel += 1) {
    const back = behind[channel]! / behind[3]!;
    line[channel] = thing[channel]! / thing[3]! - back;
    off[channel] = LINEAR[rgba[at * 4 + channel]!]! - back;
    length += line[channel]! ** 2;
    along += line[channel]! * off[channel]!;
  }
  if (length < SAME_COLOR) return null;
  const share = along / length;
  let aside = 0;
  for (let channel = 0; channel < 3; channel += 1) aside += (off[channel]! - share * line[channel]!) ** 2;
  const bgBrighter = lightness(behind) / behind[3]! > lightness(thing) / thing[3]! * 1.25;
  const limit = bgBrighter ? OFF_LINE_BRIGHT_BG : OFF_LINE;
  if (aside > limit ** 2 * length) return null;
  // The mix taken apart leaves the thing's shading and the photo's noise. The more of the pixel was background, the less its
  // hue can be trusted (dark hair turned orange), so there the hue is the thing's, and only the lightness is the pixel's.
  const own = Math.min(1, Math.max(0, share)), trust = Math.min(1, Math.max(0, (own - 0.75) / 0.25));
  const pure = line.map((value, channel) => thing[channel]! / thing[3]! + own * (off[channel]! - share * value));
  const light = lightness(pure), thingLight = lightness(thing) / thing[3]!;
  const scale = Math.min(MOST_SHADING, Math.max(1 / MOST_SHADING, light / Math.max(1e-4, thingLight)));
  const change = pure.map((value, channel) => {
    const alike = thing[channel]! / thing[3]! * scale;
    const near = Math.min(alike * MOST_SHADING + 0.01, Math.max(alike / MOST_SHADING, value));
    return alike + trust * (near - alike) - behind[channel]! / behind[3]! - off[channel]!;
  });
  return { share: own, change };
}

/** Whether most pixels beside this one could not be told: changed alone, it would be a speck among them. */
function standsAlone(told: Int8Array, at: number, width: number): boolean {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (dx !== 0 || dy !== 0) sum += told[at + dy * width + dx] ?? 0;
  return sum < 0;
}

/** Whether the inner end of the rim round a pixel still has the outside's color: then the thing is that color itself. */
function isOwnRim(inner: ReadonlyMap<number, number>, share: Float32Array, at: number, width: number, reach: number): boolean {
  let sum = 0, count = 0;
  // Every other pixel is enough of a line that runs through the whole square.
  for (let dy = -reach; dy <= reach; dy += 2) for (let dx = -reach; dx <= reach; dx += 1) {
    const n = inner.get(at + dy * width + dx);
    if (n !== undefined) { sum += share[n]!; count += 1; }
  }
  return count > 0 && sum / count < OWN_RIM;
}
