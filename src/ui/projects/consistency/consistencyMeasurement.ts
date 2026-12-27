/** Measures one photo for Check Consistency. Runs in the project worker, on pixels already reduced to screen size. */
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { ConsistencyMeasurement, ConsistencyTint } from '@/lib/library/projectConsistencyStore';
import { paperOfPhoto } from '@/lib/automation/agent/creativePartner/regions/paperOfPhoto';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { outlineBox, readProduct } from './productOutline';

type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };
type Rgb = readonly [number, number, number];

const SEGMENTS_PER_SIDE = 6;
/** A backdrop is plain when this share of the frame's edge is quiet and one color. */
const PLAIN_SHARE = 0.7;
/** Or when what is not backdrop keeps to one side, as a product cut by the frame does; a floor also shows at two corners. */
const STRAY_PATCHES = 3;
const QUIET_DEVIATION = 7;
/** A studio falloff can be deep, but past this the edge is showing different things. */
const MAX_PLAIN_RANGE = 0.42;

export const luma = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Relative to the brightest channel, so exposure leaves it alone; dark pixels count for less, as their ratio is noise. */
export function tintOf([r, g, b]: Rgb): ConsistencyTint {
  const top = Math.max(r, g, b, 64);
  return { warm: (r - b) / top, green: (g - (r + b) / 2) / top };
}

function middle(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
}

/** The backdrop read from the frame's edge, or null when the edge shows a room, a table or several things. */
function readBackdrop({ width, height, data }: Pixels): { rgb: Rgb; uneven: number } | null {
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
  if (patches.length < SEGMENTS_PER_SIDE * 2) return null;
  const rgb = [0, 1, 2].map(c => middle(patches.map(patch => patch.rgb[c]!))) as [number, number, number];
  const own = tintOf(rgb), level = luma(...rgb);
  const agreeing = patches.filter(patch => {
    const tint = tintOf(patch.rgb);
    return Math.abs(tint.warm - own.warm) + Math.abs(tint.green - own.green) <= 0.14 && Math.abs(luma(...patch.rgb) - level) <= MAX_PLAIN_RANGE;
  });
  const others = [0, 1, 2, 3].map(side => SEGMENTS_PER_SIDE - agreeing.filter(patch => patch.side === side).length);
  const stray = others.reduce((sum, count) => sum + count, 0) - Math.max(...others);
  // A product filling the frame can reach two facing sides and leave the other two all backdrop.
  const facing = others[0]! + others[1]! <= 2 || others[2]! + others[3]! <= 2;
  if (agreeing.length < SEGMENTS_PER_SIDE * 4 * PLAIN_SHARE && stray > STRAY_PATCHES && !facing) return null;
  // Read without its worst side: the shadow of a product standing near the frame is not an uneven backdrop.
  const uneven = Math.min(...[0, 1, 2, 3].map(side => {
    const levels = agreeing.filter(patch => patch.side !== side).map(patch => luma(...patch.rgb));
    return levels.length ? Math.max(...levels) - Math.min(...levels) : 0;
  }));
  return uneven > MAX_PLAIN_RANGE ? null : { rgb, uneven };
}

/**
 * The steepest edges' one-pixel step as a share of the whole edge's height. Blur spreads the same height over more
 * pixels, so this does not depend on how much texture a product has, as a plain sharpness score does.
 */
function edgeSteepness({ width, height, data }: Pixels): number | null {
  const reach = 6, gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = luma(data[p]!, data[p + 1]!, data[p + 2]!);
  const ratios: number[] = [];
  const line = (start: number, step: number, length: number) => {
    for (let i = reach; i < length - reach; i += reach) {
      let low = 1, high = 0, steep = 0;
      for (let k = -reach; k < reach; k++) {
        const a = gray[start + (i + k) * step]!, b = gray[start + (i + k + 1) * step]!;
        low = Math.min(low, a, b); high = Math.max(high, a, b); steep = Math.max(steep, Math.abs(b - a));
      }
      if (high - low >= 0.16) ratios.push(steep / (high - low));
    }
  };
  for (let y = reach; y < height - reach; y += 3) line(y * width, 1, width);
  for (let x = reach; x < width - reach; x += 3) line(x, width, height);
  if (ratios.length < 40) return null;
  ratios.sort((a, b) => a - b);
  return Math.min(1, ratios[Math.floor(ratios.length * 0.85)]!);
}

/** Clearly not backdrop: a different color, or far darker or lighter than a soft shadow on it makes it. */
function differs(r: number, g: number, b: number, backdrop: Rgb): boolean {
  const tint = tintOf([r, g, b]), own = tintOf(backdrop), level = luma(r, g, b) / Math.max(0.05, luma(...backdrop));
  return level < 0.72 || level > 1.28 || Math.abs(tint.warm - own.warm) + Math.abs(tint.green - own.green) > 0.14;
}

/** The box of everything that stands off an even backdrop, for photos the product cut-out declines. */
function contrastBox({ width, height, data }: Pixels, backdrop: Rgb) {
  const columns = new Uint32Array(width), rows = new Uint32Array(height);
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 4) {
    if (Math.max(Math.abs(data[p]! - backdrop[0]), Math.abs(data[p + 1]! - backdrop[1]), Math.abs(data[p + 2]! - backdrop[2])) > 22) { columns[x]!++; rows[y]!++; }
  }
  const from = (counts: Uint32Array, need: number) => counts.findIndex(count => count >= need);
  const to = (counts: Uint32Array, need: number) => {
    let last = counts.length - 1;
    while (last >= 0 && counts[last]! < need) last--;
    return last;
  };
  const x = from(columns, height * 0.02), y = from(rows, width * 0.02);
  if (x < 0 || y < 0) return null;
  return { x, y, width: to(columns, height * 0.02) - x + 1, height: to(rows, width * 0.02) - y + 1 };
}

/**
 * The product without the shadow beside it: a soft shadow keeps the backdrop's tint and much of its light. Null when too
 * little of what stands off the backdrop is surely product, as with a white cup; then the whole box is the best answer.
 */
function bodyBox(photo: Pixels, backdrop: Rgb): ReturnType<typeof contrastBox> {
  const { width, height, data } = photo, body = new Uint8Array(data);
  let off = 0, sure = 0;
  for (let p = 0; p < data.length; p += 4) {
    const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    const stands = Math.max(Math.abs(r - backdrop[0]), Math.abs(g - backdrop[1]), Math.abs(b - backdrop[2])) > 22;
    if (stands) off++;
    const tint = tintOf([r, g, b]), own = tintOf(backdrop);
    if (stands && (luma(r, g, b) < 0.45 * luma(...backdrop) || Math.abs(tint.warm - own.warm) + Math.abs(tint.green - own.green) > 0.14)) sure++;
    else { body[p] = backdrop[0]; body[p + 1] = backdrop[1]; body[p + 2] = backdrop[2]; }
  }
  return sure >= off * 0.5 ? contrastBox({ width, height, data: body }, backdrop) : null;
}

/** Whether something other than backdrop runs along a good part of any one side of the frame. */
function touchesFrame({ width, height, data }: Pixels, backdrop: Rgb): boolean {
  const side = (start: number, step: number, length: number) => {
    let count = 0;
    for (let i = 0, p = start * 4; i < length; i++, p += step * 4) if (differs(data[p]!, data[p + 1]!, data[p + 2]!, backdrop)) count++;
    return count >= length * 0.08;
  };
  return side(0, 1, width) || side((height - 1) * width, 1, width) || side(0, width, height) || side(width - 1, width, height);
}

/**
 * The photo as it would be with its backdrop at one light gray. How far a soft shadow stands off its backdrop depends on
 * the photo's light, so without this one product measures a tenth larger or smaller in a darker or a tinted photo.
 */
function inOneLight(photo: Pixels, backdrop: Rgb): Pixels {
  if (Math.min(...backdrop) < 90) return photo;
  const data = new Uint8Array(photo.data), tables = backdrop.map(channel => Uint8Array.from({ length: 256 }, (_, v) => Math.min(255, Math.round(v * 236 / channel))));
  for (let p = 0; p < data.length; p += 4) for (let c = 0; c < 3; c++) data[p + c] = tables[c]![data[p + c]!]!;
  return { ...photo, data };
}

/** Past this the paper is not one surface: a wall and a floor, or light falling through a window. */
const SMOOTH_NOISE = 0.016;

/** `fine` is the photo at up to 640 px, for its edges; `coarse` the same photo at up to 320 px, for everything else. */
export function measureConsistencyPhoto(fine: Pixels, coarse: Pixels, sourceWidth: number, sourceHeight: number): ConsistencyMeasurement {
  const { width, height, data } = coarse, count = width * height;
  let clear = 0;
  for (let p = 3; p < data.length; p += 4) if (data[p]! <= 16) clear++;
  const cutout = clear >= count * 0.01;
  const backdrop = cutout ? null : readBackdrop(coarse);
  const lit = backdrop ? inOneLight(coarse, backdrop.rgb) : coarse, litBackdrop: Rgb | null = backdrop && (lit === coarse ? backdrop.rgb : [236, 236, 236]);
  const subject = cutout || backdrop ? deriveClassicalSubject({ width, height, rgba: lit.data }) : null;
  const cropped = subject?.evidence.reason === 'cropped-at-source-frame' || (litBackdrop !== null && touchesFrame(lit, litBackdrop));
  const alpha = subject?.evidence.alpha && !subject.busy ? subject.evidence.alpha : null;
  const cut = alpha && wholeProductBounds(alpha, lit);
  const paper = backdrop ? paperOfPhoto(coarse, backdrop.rgb) : null, smooth = paper !== null && paper.surface.noise <= SMOOTH_NOISE, standing = smooth && !cropped ? readProduct(paper, data) : null;
  const box = (standing && outlineBox(paper!)) ?? (litBackdrop && (cut || backdrop!.uneven <= 0.1) ? bodyBox(lit, litBackdrop) : null) ?? cut ?? (litBackdrop && backdrop!.uneven <= 0.1 ? contrastBox(lit, litBackdrop) : null);

  const histogram = new Uint32Array(256), product = new Uint32Array(256), warm: number[] = [], green: number[] = [];
  let sum = 0, visible = 0, productPixels = 0;
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    if (data[p + 3]! < 128) continue;
    const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!, level = luma(r, g, b);
    visible++; sum += level; histogram[Math.round(level * 255)]!++;
    // The cut-out keeps a white label on a white backdrop; without one, only what stands off the backdrop is product.
    if (alpha ? alpha[i]! < 128 : backdrop && Math.max(Math.abs(r - backdrop.rgb[0]), Math.abs(g - backdrop.rgb[1]), Math.abs(b - backdrop.rgb[2])) < 36) continue;
    productPixels++; product[Math.round(level * 255)]!++;
    if (level < 0.2 || level > 0.95 || Math.max(r, g, b) - Math.min(r, g, b) > 0.22 * Math.max(r, g, b)) continue;
    const tint = tintOf([r, g, b]);
    warm.push(tint.warm); green.push(tint.green);
  }
  let seen = 0, highlight = 255;
  while (highlight > 0 && (seen += histogram[highlight]!) < visible * 0.01) highlight--;
  let under = 0, shadow = 0;
  while (shadow < 255 && (under += product[shadow]!) < productPixels * 0.01) shadow++;
  return {
    width: sourceWidth, height: sourceHeight,
    kind: cutout ? 'cutout' : backdrop ? 'plain' : 'scene',
    backdrop: backdrop?.rgb ?? null, uneven: backdrop?.uneven ?? null,
    mean: visible ? sum / visible : 0, highlight: highlight / 255, shadow: shadow / 255,
    neutral: warm.length >= Math.max(60, count * 0.004) ? { warm: middle(warm), green: middle(green) } : null,
    framing: box ? {
      fill: Math.min(1, Math.max(box.width / width, box.height / height)),
      x: Math.min(1, (box.x + box.width / 2) / width), y: Math.min(1, (box.y + box.height / 2) / height),
    } : null,
    cropped,
    sharpness: edgeSteepness(fine),
    smooth, product: standing,
  };
}
