import { labelComponents, nearestSiteIndex, squaredDistanceTransform } from '@/lib/marketplace/morphology';

// What a background replacement takes back from the shared subject matte. The matte also drives selections, recipes and
// saved Looks, where a closed gap is harmless or handled later, so the correction lives here and not in the matte.

/** Every channel at or above this is clipped white: a white label and a white backdrop then read the same. */
const CLIPPED = 250;
/** Most a gap may differ, across the part that encloses it, from the backdrop on the other side: the same lit surface. */
const SAME_SURFACE = 1.8;
/** A part this thin for the size of its opening is a ring, strap or frame, not a panel with a label on it. */
const THIN_PART = 0.2;
/** A neutral part passing more of the backdrop's light than this can be a glass wall. */
const GLASS_LIGHT = 0.45;
/** Least share of the product an opening covers; a smaller patch is a name plate, a sticker or a glint. */
const LEAST_OPENING = 0.01;
/** An opening filling more of its box than this is a rectangle, the shape of labels, windows and screens. */
const RECTANGLE = 0.9;

/** `span` is the shorter side of the whole photo: sizes follow the photo, also where only part of it is searched. */
interface Matte { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly alpha: Uint8Array; readonly span: number }

/** A 0/1 plane; a plain loop, because `Uint8Array.from` with a callback is several times slower on a full photo. */
function planeWhere(length: number, test: (i: number) => boolean): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) if (test(i)) out[i] = 1;
  return out;
}

const quantile = (sorted: readonly number[], share: number): number => sorted[Math.floor((sorted.length - 1) * share)]!;
const ascending = (values: number[]): number[] => values.sort((a, b) => a - b);

function meanAround(matte: Matte, at: number, radius: number, wanted: (i: number) => boolean): [number, number, number] | null {
  const { width, height, rgba } = matte, x = at % width, y = (at - x) / width;
  let r = 0, g = 0, b = 0, n = 0;
  for (let ny = Math.max(0, y - radius); ny <= Math.min(height - 1, y + radius); ny += 1) {
    for (let nx = Math.max(0, x - radius); nx <= Math.min(width - 1, x + radius); nx += 1) {
      const i = ny * width + nx;
      if (!wanted(i)) continue;
      r += rgba[i * 4]!; g += rgba[i * 4 + 1]!; b += rgba[i * 4 + 2]!; n += 1;
    }
  }
  return n ? [r / n, g / n, b / n] : null;
}

/** The largest difference in any channel between two pixels. */
const apart = (rgba: Uint8Array, i: number, j: number): number => Math.max(Math.abs(rgba[i * 4]! - rgba[j * 4]!),
  Math.abs(rgba[i * 4 + 1]! - rgba[j * 4 + 1]!), Math.abs(rgba[i * 4 + 2]! - rgba[j * 4 + 2]!));

/**
 * The backdrop as it would look behind the product: the photo outside the matte, averaged in cells and carried inwards
 * from the nearest cells. A fit over the whole photo is several levels off where the product's own shadow falls.
 */
function backdropBehind({ width, height, rgba, alpha, span }: Matte): (i: number, c: number) => number {
  const cell = Math.max(4, Math.round(span / 128)), gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
  let level = { w: gw, h: gh, sum: new Float32Array(gw * gh * 3), count: new Float32Array(gw * gh) };
  const held = new Uint8Array(gw * gh);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, g = Math.floor(y / cell) * gw + Math.floor(x / cell);
    if (alpha[i]! > 0) { held[g] = 1; continue; }
    level.count[g]! += 1;
    for (let c = 0; c < 3; c += 1) level.sum[g * 3 + c]! += rgba[i * 4 + c]!;
  }
  // A cell the outline crosses holds blurred product edge, so it is filled like the ones inside.
  for (let g = 0; g < held.length; g += 1) {
    const n = held[g] ? 0 : level.count[g]!;
    for (let c = 0; c < 3; c += 1) level.sum[g * 3 + c] = n ? level.sum[g * 3 + c]! / n : 0;
    level.count[g] = n ? 1 : 0;
  }
  const levels = [level];
  while (level.w > 1 || level.h > 1) {
    const w = Math.ceil(level.w / 2), h = Math.ceil(level.h / 2), next = { w, h, sum: new Float32Array(w * h * 3), count: new Float32Array(w * h) };
    for (let y = 0; y < level.h; y += 1) for (let x = 0; x < level.w; x += 1) {
      const from = y * level.w + x, to = (y >> 1) * w + (x >> 1), n = level.count[from]!;
      next.count[to]! += n;
      for (let c = 0; c < 3; c += 1) next.sum[to * 3 + c]! += level.sum[from * 3 + c]! * n;
    }
    for (let g = 0; g < next.count.length; g += 1) if (next.count[g]!) {
      for (let c = 0; c < 3; c += 1) next.sum[g * 3 + c]! /= next.count[g]!;
      next.count[g] = Math.min(1, next.count[g]!);
    }
    levels.push(next); level = next;
  }
  const read = (from: typeof level, x: number, y: number, c: number): number => {
    const x0 = Math.max(0, Math.min(from.w - 1, Math.floor(x))), y0 = Math.max(0, Math.min(from.h - 1, Math.floor(y)));
    const x1 = Math.min(from.w - 1, x0 + 1), y1 = Math.min(from.h - 1, y0 + 1), fx = Math.max(0, Math.min(1, x - x0)), fy = Math.max(0, Math.min(1, y - y0));
    const at = (px: number, py: number): number => from.sum[(py * from.w + px) * 3 + c]!;
    return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
  };
  for (let n = levels.length - 2; n >= 0; n -= 1) {
    const fine = levels[n]!, coarse = levels[n + 1]!;
    for (let y = 0; y < fine.h; y += 1) for (let x = 0; x < fine.w; x += 1) {
      const g = y * fine.w + x;
      if (!fine.count[g]) for (let c = 0; c < 3; c += 1) fine.sum[g * 3 + c] = read(coarse, (x - 0.5) / 2, (y - 0.5) / 2, c);
    }
  }
  return (i, c) => { const x = i % width; return read(levels[0]!, (x + 0.5) / cell - 0.5, ((i - x) / width + 0.5) / cell - 0.5, c); };
}

/** Whether two colours are one surface in more or less light: every channel changes by nearly the same share. */
function sameTint(r: number, g: number, b: number, toR: number, toG: number, toB: number): boolean {
  const x = r / Math.max(1, toR), y = g / Math.max(1, toG), z = b / Math.max(1, toB);
  const least = Math.min(x, y, z), most = Math.max(x, y, z);
  // Two levels of noise weigh more on a dark backdrop.
  return least >= 0.82 && most <= 1.15 && most - least <= 0.045 + 3 / Math.max(20, Math.min(toR, toG, toB));
}

interface Patch { readonly id: number; readonly box: Readonly<{ x: number; y: number; width: number; height: number }>; readonly pixels: number }

/**
 * Patches of the matte that have the backdrop's colour, in more or less light, with clearly different product all round.
 * The colour carried in from outside only seeds a patch: where a tinted shadow lies on one side it is too far off to
 * bound one, so each patch grows by its own colour.
 */
function backdropPatches(matte: Matte): Readonly<{ patches: readonly Patch[]; labels: Int32Array }> | null {
  const { width, height, rgba, alpha } = matte, behind = backdropBehind(matte);
  let product = 0;
  const like = planeWhere(alpha.length, i => {
    if (alpha[i]! < 128) return false;
    product += 1;
    return sameTint(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, behind(i, 0), behind(i, 1), behind(i, 2));
  });
  const least = product * LEAST_OPENING;
  const seeds = labelComponents(like, width, height, 4), labels = new Int32Array(alpha.length), patches: Patch[] = [];
  for (const seed of seeds.components.filter(({ pixels }) => pixels >= least / 2).sort((m, n) => n.pixels - m.pixels)) {
    const id = patches.length + 1, queue: number[] = [];
    let r = 0, g = 0, b = 0;
    for (let y = seed.box.y; y < seed.box.y + seed.box.height; y += 1) for (let x = seed.box.x; x < seed.box.x + seed.box.width; x += 1) {
      const i = y * width + x;
      if (seeds.labels[i] !== seed.id || labels[i]) continue;
      labels[i] = id; queue.push(i);
      r += rgba[i * 4]!; g += rgba[i * 4 + 1]!; b += rgba[i * 4 + 2]!;
    }
    if (queue.length < least / 2) { for (const i of queue) labels[i] = 0; continue; }
    r /= queue.length; g /= queue.length; b /= queue.length;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    for (let n = 0; n < queue.length; n += 1) {
      const i = queue[n]!, x = i % width, y = (i - x) / width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const j of [x > 0 ? i - 1 : i, x < width - 1 ? i + 1 : i, i - width, i + width]) {
        if (j < 0 || j >= labels.length || labels[j] || alpha[j]! < 128 || !sameTint(rgba[j * 4]!, rgba[j * 4 + 1]!, rgba[j * 4 + 2]!, r, g, b)) continue;
        labels[j] = id; queue.push(j);
      }
    }
    // Noise leaves single pixels out, and each would count as rim.
    for (let y = Math.max(1, y0); y <= Math.min(height - 2, y1); y += 1) for (let x = Math.max(1, x0); x <= Math.min(width - 2, x1); x += 1) {
      const i = y * width + x;
      if (labels[i] || alpha[i]! < 128) continue;
      if ((labels[i - 1] === id ? 1 : 0) + (labels[i + 1] === id ? 1 : 0) + (labels[i - width] === id ? 1 : 0) + (labels[i + width] === id ? 1 : 0) >= 3) { labels[i] = id; queue.push(i); }
    }
    patches.push({ id, box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, pixels: queue.length });
  }
  const kept = patches.filter(({ id, box, pixels }) => {
    if (pixels < least || box.x < 6 || box.y < 6 || box.x + box.width > width - 6 || box.y + box.height > height - 6) return false;
    let rim = 0, clear = 0, open = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      for (const d of [-1, 1, -width, width]) {
        if (labels[i + d] === id) continue;
        rim += 1;
        // Counted on the way out, so a wire two pixels thick is seen before the backdrop beyond it.
        let edge = false, out = 1;
        for (; out <= 5 && !edge && alpha[i + d * out]! >= 128; out += 1) edge = apart(rgba, i, i + d * out) >= 30;
        if (edge) clear += 1;
        else if (out <= 5) open += 1;
      }
    }
    return open <= rim * 0.1 && clear >= rim * 0.75 && !hasPrint(labels, id, box, pixels, width);
  });
  return kept.length ? { patches: kept, labels } : null;
}

/** Whether marks of another colour lie loose inside a patch: lettering on a label, the hands of a clock. Nothing floats in a gap. */
function hasPrint(labels: Int32Array, id: number, box: Readonly<{ x: number; y: number; width: number; height: number }>, pixels: number, width: number): boolean {
  const w = box.width + 2, h = box.height + 2, reached = new Uint8Array(w * h), queue = [0];
  reached[0] = 1;
  let outside = 0;
  while (queue.length) {
    const i = queue.pop()!, x = i % w, y = (i - x) / w;
    outside += 1;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || reached[ny * w + nx]) continue;
      if (nx > 0 && ny > 0 && nx < w - 1 && ny < h - 1 && labels[(box.y + ny - 1) * width + box.x + nx - 1] === id) continue;
      reached[ny * w + nx] = 1; queue.push(ny * w + nx);
    }
  }
  return w * h - outside - pixels > pixels * 0.01;
}

/**
 * Whether the part enclosing a patch stands off the product, as a handle does: just past both ends of that part there is
 * backdrop level with the patch, and the product's body behind it. Past a label or a window the panel either carries on
 * level with the patch or ends altogether. `ux, uy` points from the patch out through its thin part.
 */
function standsOff({ width, height, alpha }: Matte, patch: readonly number[], ux: number, uy: number, part: number): boolean {
  let cx = 0, cy = 0;
  for (const i of patch) { const x = i % width; cx += x; cy += (i - x) / width; }
  cx /= patch.length; cy /= patch.length;
  let out = 0, back = 0, low = 0, high = 0;
  for (const i of patch) {
    const x = i % width - cx, y = Math.floor(i / width) - cy, s = x * ux + y * uy, t = y * ux - x * uy;
    out = Math.max(out, s); back = Math.min(back, s); low = Math.min(low, t); high = Math.max(high, t);
  }
  const covered = (s: number, t: number): boolean => {
    const x = Math.round(cx + s * ux - t * uy), y = Math.round(cy + s * uy + t * ux);
    return x >= 0 && y >= 0 && x < width && y < height && alpha[y * width + x]! >= 128;
  };
  const look = Math.max(4, Math.round((high - low) * 0.25)), behind = back - (out - back);
  return ([[low, -1], [high, 1]] as const).every(([end, way]) => {
    let body = 0;
    for (let n = 0; n < look; n += 1) {
      const t = end + way * (part * 1.3 + n);
      let s = out + part;
      while (s >= behind && !covered(s, t)) s -= 1;
      if (s < 0 && s >= behind) body += 1;
    }
    return body >= look * 0.6;
  });
}

/**
 * Marks the openings that show the backdrop. A patch of backdrop colour ringed by product also describes a blank label,
 * a pale window and a clear tumbler. Two things set a real opening apart: the backdrop carries on unchanged on the far
 * side of a thin part, or the part stands off the product's body (a handle) with the same colour on both sides, shaded
 * on one of them. A patch with neither keeps its pixels.
 */
function markOpenings(matte: Matte, released: Uint8Array): void {
  const { width, height, alpha } = matte;
  const found = backdropPatches(matte);
  if (!found) return;
  const { patches, labels } = found;
  const exterior = planeWhere(alpha.length, i => alpha[i]! < 128);
  const distance = squaredDistanceTransform(exterior, width, height);
  const nearest = nearestSiteIndex(exterior, width, height, Math.max(width, height));
  let product = 0;
  for (let i = 0; i < exterior.length; i += 1) if (!exterior[i]) product += 1;

  for (const { id, box, pixels } of patches) {
    const rim: number[] = [];
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] === id && (labels[i - 1] !== id || labels[i + 1] !== id || labels[i - width] !== id || labels[i + width] !== id)) rim.push(i);
    }
    const depths = ascending(rim.map(i => Math.sqrt(distance[i]!)));
    const part = quantile(depths, 0.1), thin = 1.5 * part + 2;
    const across: number[] = [], shading: number[] = [], tint: number[] = [], light: number[] = [], partTint: number[] = [];
    let clipped = 0, towardsX = 0, towardsY = 0;
    for (const i of rim) {
      const depth = Math.sqrt(distance[i]!);
      if (depth > thin) continue;
      const far = nearest[i]!, x = i % width, y = (i - x) / width;
      const ux = (far % width - x) / Math.max(1, depth), uy = (Math.floor(far / width) - y) / Math.max(1, depth);
      const at = (step: number): number => Math.max(0, Math.min(height - 1, Math.round(y + uy * step))) * width
        + Math.max(0, Math.min(width - 1, Math.round(x + ux * step)));
      const inside = meanAround(matte, at(-5), 2, j => labels[j] === id);
      const outside = meanAround(matte, at(depth + 5), 2, j => alpha[j] === 0);
      const between = meanAround(matte, at(depth / 2), 1, () => true);
      if (!inside || !outside || !between) continue;
      const shade = inside.map((value, c) => value / Math.max(1, outside[c]!)), pass = between.map((value, c) => value / Math.max(1, outside[c]!));
      across.push(Math.max(...inside.map((value, c) => Math.abs(value - outside[c]!))));
      shading.push(Math.max(...shade)); tint.push(Math.max(...shade) - Math.min(...shade));
      light.push(Math.max(...pass)); partTint.push(Math.max(...pass) - Math.min(...pass));
      if (Math.min(...outside) >= CLIPPED) clipped += 1;
      towardsX += ux; towardsY += uy;
    }
    if (across.length < 8) continue;
    for (const values of [across, shading, tint, light, partTint]) ascending(values);
    // A glass body is mostly its own clear middle; an opaque grey wire round a small opening is not.
    const glassWall = quantile(partTint, 0.5) < 0.1 && quantile(light, 0.5) > GLASS_LIGHT && part / Math.sqrt(pixels) < 0.1;
    if (glassWall && pixels > product * 0.2) continue;
    const thinShare = depths.filter(depth => depth <= thin).length / depths.length;
    const sameSurface = clipped < across.length / 2 && quantile(across, 0.8) <= SAME_SURFACE;
    // An even rim all the way round is a ring or a plate with a coloured edge; nothing here tells them apart.
    if (thinShare > 0.8) continue;
    let open: boolean;
    if (pixels > box.width * box.height * RECTANGLE) {
      // Legs and stretchers: thin on most sides, and the rest deep in the seat or body they carry.
      open = sameSurface && thinShare >= 0.58 && quantile(depths, 0.9) >= part * 2.5;
    } else if (sameSurface && part / Math.sqrt(pixels) <= THIN_PART) {
      open = true;
    } else {
      // The far side may lie in the product's shadow, which takes on some of the product's own colour.
      const shadedOnly = quantile(shading, 0.8) <= 1.15 && quantile(shading, 0.2) >= 0.8 && quantile(tint, 0.5) <= 0.03 && quantile(tint, 0.8) <= 0.06;
      const patch: number[] = [];
      for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) if (labels[y * width + x] === id) patch.push(y * width + x);
      const length = Math.hypot(towardsX, towardsY);
      open = shadedOnly && !glassWall && thinShare >= 0.4 && length > 0 && standsOff(matte, patch, towardsX / length, towardsY / length, part);
    }
    if (!open) continue;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] === id) released[i] = 1;
    }
  }
}

/** A colour without its brightness: green and blue as shares of red. */
const hueOf = (r: number, g: number, b: number): readonly [number, number] => [g / Math.max(6, r), b / Math.max(6, r)];
const hueGap = (a: readonly [number, number], b: readonly [number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Marks the darkest part of the floor shadow where the matte took it for product. Walks in from the outside through
 * colour that only darkens, without crossing an edge, while the hue stays nearer the floor just outside than the product
 * further in. The floor is read next to the outline, not from the whole backdrop: a shadow beside clay is itself warm.
 * The walk counts only when it stays small and stops at a clear edge all along.
 */
function markShadow(matte: Matte, released: Uint8Array): void {
  const { width, height, rgba, alpha } = matte;
  let top = height, bottom = -1, product = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) {
    const y = Math.floor(i / width);
    top = Math.min(top, y); bottom = Math.max(bottom, y); product += 1;
  }
  if (bottom < 0) return;
  const backdrop = [0, 1, 2].map(c => {
    const border: number[] = [];
    for (let x = 0; x < width; x += 1) for (const y of [0, height - 1]) if (alpha[y * width + x] === 0) border.push(rgba[(y * width + x) * 4 + c]!);
    for (let y = 0; y < height; y += 1) for (const x of [0, width - 1]) if (alpha[y * width + x] === 0) border.push(rgba[(y * width + x) * 4 + c]!);
    return border.length ? quantile(ascending(border), 0.5) : 0;
  });
  if (Math.min(...backdrop) < 60) return;
  // Dark pixels are mostly noise one by one, so colour is read over 3x3 of them.
  const colourAt = (i: number): [number, number, number] => meanAround(matte, i, 1, () => true)!;
  const hueAt = (i: number): readonly [number, number] => hueOf(...colourAt(i));
  const inside = Math.max(8, Math.round(matte.span / 64));
  const first = Math.max(inside + 1, top + Math.floor((bottom - top) * 0.72)) * width, last = (height - inside - 1) * width;
  const walked = new Int32Array(alpha.length), queue: number[] = [];
  const floors: { readonly hue: readonly [number, number]; readonly most: number }[] = [];
  const visit = (from: number, i: number, floor: number): void => {
    if (walked[i] || released[i] || i < first || i >= last || alpha[i]! < 128) return;
    const here = colourAt(i), before = colourAt(from);
    // Without a difference in hue only brightness is left to show where a dark product begins.
    if (here.some((value, c) => Math.abs(value - before[c]!) > (floors[floor - 1]!.most > 0.07 ? 12 : 7))) return;
    const light = Math.max(...here.map((value, c) => value / backdrop[c]!));
    if (light >= 0.75 || light <= 0.12 || hueGap(hueOf(...here), floors[floor - 1]!.hue) > floors[floor - 1]!.most) return;
    walked[i] = floor; queue.push(i);
  };
  const neighbours = [-1, 1, -width, width];
  for (let i = first; i < last; i += 1) if (alpha[i]! < 128) for (const d of neighbours) {
    if (alpha[i + d]! < 128) continue;
    const floor = meanAround(matte, i - d * 2, 2, j => alpha[j]! < 128);
    if (!floor) continue;
    const hue = hueOf(...floor);
    // Twice as deep too: where the matte holds a wide band of shadow, the nearer sample is still shadow.
    const apartInside = Math.max(...[inside, inside * 2].map(deep => {
      const at = i + d * deep, body = at >= 0 && at < alpha.length ? meanAround(matte, at, 2, j => alpha[j]! >= 128) : undefined;
      return body ? hueGap(hue, hueOf(...body)) : 0;
    }));
    floors.push({ hue, most: Math.max(0.05, Math.min(0.24, apartInside / 2)) });
    visit(i, i + d, floors.length);
  }
  for (let n = 0; n < queue.length; n += 1) for (const d of neighbours) visit(queue[n]!, queue[n]! + d, walked[queue[n]!]!);
  if (!queue.length) return;
  const { components, labels } = labelComponents(planeWhere(walked.length, i => walked[i]! > 0), width, height, 4);
  for (const { id, box, pixels } of components) {
    if (pixels > product * 0.03) continue;
    let met = 0, clear = 0;
    const own: number[] = [];
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      own.push(i);
      for (const d of neighbours) {
        if (walked[i + d] || alpha[i + d]! < 128) continue;
        met += 1;
        // A round base turns away from the camera, so its edge in shadow is several pixels soft.
        for (let n = 3; n <= 8; n += 1) if (apart(rgba, i, i + d * n) >= 40 || hueGap(hueAt(i), hueAt(i + d * n)) >= 0.12) { clear += 1; break; }
      }
    }
    if (met > 0 && clear >= met * 0.8) for (const i of own) released[i] = 1;
  }
}

/** The area outside the matte that reaches the frame. Small holes the matte left inside a pale product border on product. */
function outsideOf({ width, height, alpha }: Matte): Uint8Array {
  const { components, labels } = labelComponents(planeWhere(alpha.length, i => alpha[i]! < 128), width, height, 4);
  const reaching = new Set(components.filter(({ box }) => box.x === 0 || box.y === 0 || box.x + box.width === width || box.y + box.height === height).map(({ id }) => id));
  return planeWhere(labels.length, i => reaching.has(labels[i]!));
}

/**
 * Marks the untouched backdrop the matte holds along its outline, a few pixels at most. It counts only where it equals
 * the backdrop outside and the product right behind it clearly does not.
 */
function markFringe(matte: Matte, released: Uint8Array): void {
  const { width, height, rgba, alpha } = matte;
  const outside = outsideOf(matte);
  const deepest = Math.max(3, Math.round(matte.span / 170)), margin = deepest + 4;
  for (let y = margin; y < height - margin; y += 1) for (let x = margin; x < width - margin; x += 1) {
    const i = y * width + x;
    if (!outside[i]) continue;
    for (const d of [-1, 1, -width, width]) {
      if (alpha[i + d]! < 128 || alpha[i - d * 3]! >= 128) continue;
      const back = i - d * 3;
      let deep = 0;
      while (deep < deepest && apart(rgba, back, i + d * (deep + 1)) <= 14) deep += 1;
      if (deep === 0 || apart(rgba, back, i + d * (deep + 3)) < 40) continue;
      for (let n = 1; n <= deep; n += 1) if (alpha[i + d * n]! >= 128) released[i + d * n] = 1;
    }
  }
}

/**
 * Marks small pockets of untouched backdrop open to the outside: the corner where a handle meets the body, and what
 * {@link markFringe} leaves at steps of the outline. Larger areas stay: a pale sole or trim can look the same.
 */
function markPockets(matte: Matte, released: Uint8Array): void {
  const { width, height, rgba, alpha } = matte, margin = 7, outside = outsideOf(matte);
  let product = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) product += 1;
  const walked = new Uint8Array(alpha.length), queue: number[] = [], floors: number[] = [];
  const visit = (i: number, r: number, g: number, b: number): void => {
    const x = i % width, y = (i - x) / width;
    if (walked[i] || released[i] || alpha[i]! < 128 || x < margin || y < margin || x >= width - margin || y >= height - margin) return;
    if (Math.max(Math.abs(rgba[i * 4]! - r), Math.abs(rgba[i * 4 + 1]! - g), Math.abs(rgba[i * 4 + 2]! - b)) > 12) return;
    walked[i] = 1; queue.push(i); floors.push(r, g, b);
  };
  const neighbours = [-1, 1, -width, width];
  for (let y = margin; y < height - margin; y += 1) for (let x = margin; x < width - margin; x += 1) {
    const i = y * width + x;
    if (alpha[i]! < 128) continue;
    for (const d of neighbours) {
      if (!outside[i + d] || walked[i]) continue;
      const floor = meanAround(matte, i + d * 3, 2, j => outside[j] === 1);
      if (floor) visit(i, ...floor);
    }
  }
  for (let n = 0; n < queue.length; n += 1) for (const d of neighbours) visit(queue[n]! + d, floors[n * 3]!, floors[n * 3 + 1]!, floors[n * 3 + 2]!);
  if (!queue.length) return;
  const { components, labels } = labelComponents(walked, width, height, 4);
  for (const { id, box, pixels } of components) {
    if (pixels > product * 0.003) continue;
    let met = 0, clear = 0;
    const own: number[] = [];
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      own.push(i);
      for (const d of neighbours) {
        if (walked[i + d] || alpha[i + d]! < 128 || released[i + d]) continue;
        met += 1;
        // A sharpened photo has a bright line several pixels wide just outside the product.
        for (let n = 3; n <= 6; n += 1) if (apart(rgba, i, i + d * n) >= 40) { clear += 1; break; }
      }
    }
    if (clear >= met * 0.8) for (const i of own) released[i] = 1;
  }
}

/** Releases the few pixels the steps above cut loose from the product. Bits the matte already held apart are not touched. */
function dropCrumbs({ width, height, alpha }: Matte, released: Uint8Array): void {
  const { components, labels } = labelComponents(planeWhere(alpha.length, i => alpha[i]! >= 128 && !released[i]), width, height, 8);
  for (const { id, box, pixels } of components) {
    if (pixels > 24) continue;
    const own: number[] = [];
    let cut = false;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      own.push(i);
      cut ||= (x > 0 && released[i - 1] === 1) || (x < width - 1 && released[i + 1] === 1) || released[i - width] === 1 || released[i + width] === 1;
    }
    if (cut) for (const i of own) released[i] = 1;
  }
}

/** {@link findBackdropInMatte} on the part of the photo around the product. */
function correct(matte: Matte): Readonly<{ most: Uint8Array; openings: Uint8Array; lifted: Uint8Array }> | null {
  const { width, height, rgba, alpha } = matte;
  const openings = new Uint8Array(alpha.length);
  markOpenings(matte, openings);
  const released = openings.slice();
  markShadow(matte, released);
  markFringe(matte, released);
  markPockets(matte, released);
  if (!released.includes(1)) return null;
  dropCrumbs(matte, released);
  const most = new Uint8Array(alpha.length).fill(255);
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) {
    const i = y * width + x;
    if (released[i]) { most[i] = 0; continue; }
    if (alpha[i]! < 128) continue;
    let share = 1;
    for (const d of [-1, 1, -width, width]) {
      // The outline pixel beside a released one mixes both colours; its share of product is read from the two sides.
      const reach = released[i + d] ? 1 : released[i + d * 2] && !released[i - d] ? 2 : 0;
      if (!reach) continue;
      const out = (i + d * (reach + 1)) * 4, into = (i - d * 3) * 4;
      let along = 0, length = 0;
      for (let c = 0; c < 3; c += 1) {
        const span = rgba[into + c]! - rgba[out + c]!;
        along += span * (rgba[i * 4 + c]! - rgba[out + c]!); length += span * span;
      }
      if (length >= 1600) share = Math.min(share, Math.max(0, along / length));
    }
    if (share < 0.9) most[i] = Math.round(share * 255);
  }
  const lifted = alpha.slice();
  for (let i = 0; i < lifted.length; i += 1) if (!openings[i]) lifted[i] = Math.min(lifted[i]!, most[i]!);
  return { most, openings, lifted };
}

/**
 * The most of each pixel that a background replacement may keep as product, on the matte's grid: 0 where the matte
 * covers backdrop, a share along the new edge, 255 elsewhere. Null when the matte covers no backdrop. `openings` marks
 * the gaps, which get the new background clean; `lifted` is the matte without the shadow it took for product, so the
 * shadow can be laid on the new background.
 */
export function findBackdropInMatte(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array):
  Readonly<{ most: Uint8Array; openings: Uint8Array; lifted: Uint8Array }> | null {
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || alpha.length !== width * height) return null;
  // Nothing far from the product matters, and the search costs by the pixel.
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (alpha[y * width + x]! > 0) {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  if (bottom < 0) return null;
  const span = Math.min(width, height), around = Math.max(24, Math.round(span / 24));
  left = Math.max(0, left - around); top = Math.max(0, top - around);
  const w = Math.min(width, right + 1 + around) - left, h = Math.min(height, bottom + 1 + around) - top;
  if (w < 16 || h < 16) return null;
  const part = { rgba: new Uint8Array(w * h * 4), alpha: new Uint8Array(w * h) };
  for (let y = 0; y < h; y += 1) {
    const from = (top + y) * width + left;
    part.rgba.set(rgba.subarray(from * 4, (from + w) * 4), y * w * 4);
    part.alpha.set(alpha.subarray(from, from + w), y * w);
  }
  const found = correct({ width: w, height: h, span, ...part });
  if (!found) return null;
  const whole = (plane: Uint8Array, into: Uint8Array): Uint8Array => {
    for (let y = 0; y < h; y += 1) into.set(plane.subarray(y * w, (y + 1) * w), (top + y) * width + left);
    return into;
  };
  return {
    most: whole(found.most, new Uint8Array(alpha.length).fill(255)),
    openings: whole(found.openings, new Uint8Array(alpha.length)),
    lifted: whole(found.lifted, alpha.slice()),
  };
}
