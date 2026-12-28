import { readFootShadow } from '@/lib/hand/existingShadow';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { prepareSourceToDocumentPoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { CONTACT_SHADOW_COPY } from './contactShadowCopy';

type Sample = { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray };

export interface ContactShadow {
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly blur: number;
}

export function measureContactShadow(layer: Layer, pixels: Sample, mask: Sample | null, canvas: { width: number; height: number }): ContactShadow | null {
  const { width, height } = pixels;
  const occupied = new Uint8Array(width * height);
  let open = false;
  for (let y = 0; y < height; y++) {
    const maskY = mask ? Math.min(mask.height - 1, Math.floor((y + 0.5) * mask.height / height)) : 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const maskX = mask ? Math.min(mask.width - 1, Math.floor((x + 0.5) * mask.width / width)) : 0;
      const maskValue = mask ? mask.data[(maskY * mask.width + maskX) * 4]! / 255 : 1;
      occupied[i] = pixels.data[i * 4 + 3]! * maskValue >= 128 ? 1 : 0;
      if (occupied[i] === 0) open = true;
    }
  }
  if (!open) return null;
  const { labels, components } = labelComponents(occupied, width, height);
  const largest = components.reduce<(typeof components)[number] | null>((main, candidate) =>
    !main || candidate.pixels > main.pixels ? candidate : main, null);
  if (!largest || largest.pixels < 4) return null;

  // A backrest or a lid can be cut loose from the rest: what stands over or under the main part belongs to it.
  const parts = new Set(components.filter(({ box, pixels: size }) => size >= largest.pixels * 0.02
    && box.x < largest.box.x + largest.box.width && box.x + box.width > largest.box.x).map(({ id }) => id));
  const footprint: { x: number; y: number }[] = [];
  let top = canvas.height, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!parts.has(labels[y * width + x]!)) continue;
      const point = trySourceToDocumentPoint(layer, {
        x: (x + 0.5) * layer.sourceSize.w / width,
        y: (y + 0.5) * layer.sourceSize.h / height,
      });
      if (!point || point.x < 0 || point.y < 0 || point.x >= canvas.width || point.y >= canvas.height) continue;
      footprint.push(point);
      top = Math.min(top, point.y);
      bottom = Math.max(bottom, point.y);
    }
  }
  const subjectHeight = bottom - top;
  if (subjectHeight <= 0 || bottom >= canvas.height - 2) return null;
  // The floor lies below the eye. What ends this high hangs, or is fixed to the wall.
  if (bottom < canvas.height * HIGHEST_FLOOR) return null;
  const floorBand = Math.max(2, subjectHeight * 0.08);
  const feet = findFeet(footprint, subjectHeight, bottom);
  const back = Math.min(...feet.map((foot) => foot.y));
  if (feet.length > 1 && bottom - back > floorBand) {
    // Legs that end at different heights stand at different depths: one soft pool lies under them all. Measured at the
    // lowest edge alone, a chair would get a speck under its nearest leg.
    const footLeft = Math.min(...feet.map((foot) => foot.left));
    const footRight = Math.max(...feet.map((foot) => foot.right));
    const poolW = Math.max(4, (footRight - footLeft) * 1.16);
    const poolH = Math.min(poolW * 0.6, (bottom - back) * 1.3 + subjectHeight * 0.03);
    return {
      rect: { x: (footLeft + footRight - poolW) / 2, y: (back + bottom - poolH) / 2, w: poolW, h: poolH },
      blur: Math.min(300, Math.max(0.7, poolH * 0.2)),
    };
  }
  const base = findBase(footprint, bottom);
  const w = Math.max(4, (base.right.x - base.left.x) * 1.08);
  const thickness = Math.max(2, Math.min(w * 0.18, subjectHeight * 0.055));
  // Seen at an angle, the base runs up from its nearest corner to one at either side. Its middle is halfway between
  // those two, so the pool reaches all three, and the far part of it lies hidden behind the subject.
  const middle = (base.left.y + base.right.y) / 2;
  const h = Math.min(w * 0.6, 2 * (bottom - middle) + thickness);
  return {
    rect: { x: (base.left.x + base.right.x - w) / 2, y: middle - h / 2, w, h },
    blur: Math.min(300, Math.max(0.7, thickness * 0.4)),
  };
}

/**
 * Whether a cutout's own pixels already carry a preserved soft neutral cast shadow below/beside its feet in document
 * coordinates, distinct from a uniform or thin (<= 4 px) dark mask feather around the silhouette.
 */
export function hasPreservedCutoutShadow(layer: Layer, pixels: Sample, mask: Sample | null = null): boolean {
  const { width, height, data } = pixels;
  const place = prepareSourceToDocumentPoint(layer);
  const across = layer.sourceSize.w / width, down = layer.sourceSize.h / height;
  const pt = { x: 0, y: 0 };
  const alphaAt = (x: number, y: number): number => {
    const i = y * width + x;
    const maskVal = mask ? mask.data[(Math.min(mask.height - 1, Math.floor((y + 0.5) * mask.height / height)) * mask.width + Math.min(mask.width - 1, Math.floor((x + 0.5) * mask.width / width))) * 4]! / 255 : 1;
    return data[i * 4 + 3]! * maskVal;
  };
  // Measure solid + semi-transparent bounds in document coordinates so rotated/flipped layers keep gravity pointing down.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (alphaAt(x, y) < 16) continue;
    if (!place((x + 0.5) * across, (y + 0.5) * down, pt)) continue;
    if (pt.x < minX) minX = pt.x; if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y; if (pt.y > maxY) maxY = pt.y;
  }
  if (!(maxX > minX && maxY > minY)) return false;
  place(0, 0, pt);
  const o0x = pt.x, o0y = pt.y;
  place(across, 0, pt);
  const pxScale = Math.max(1e-3, Math.hypot(pt.x - o0x, pt.y - o0y));
  const docW = maxX - minX, docH = maxY - minY;
  const step = Math.max(pxScale, Math.max(docW, docH) / 384);
  const gw = Math.max(1, Math.ceil(docW / step) + 1), gh = Math.max(1, Math.ceil(docH / step) + 1);
  const solidTop = new Int32Array(gw).fill(gh);
  const solidBot = new Int32Array(gw).fill(-1);
  const softTop = new Int32Array(gw).fill(gh);
  const softGrid = new Uint8Array(gw * gh);
  let footLeft = gw, footRight = -1, maxBot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const a = alphaAt(x, y);
    if (a < 16) continue;
    if (!place((x + 0.5) * across, (y + 0.5) * down, pt)) continue;
    const gx = Math.min(gw - 1, Math.max(0, Math.round((pt.x - minX) / step)));
    const gy = Math.min(gh - 1, Math.max(0, Math.round((pt.y - minY) / step)));
    if (a >= 200) {
      if (gy < solidTop[gx]!) solidTop[gx] = gy;
      if (gy > solidBot[gx]!) { solidBot[gx] = gy; if (gy > maxBot) maxBot = gy; }
      if (gx < footLeft) footLeft = gx;
      if (gx > footRight) footRight = gx;
    } else if (a <= 195) {
      if (gy < softTop[gx]!) softTop[gx] = gy;
      const p = (y * width + x) * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      if (Math.max(r, g, b) <= 95 && Math.max(r, g, b) - Math.min(r, g, b) <= 32) softGrid[gy * gw + gx] = 1;
    }
  }
  const footW = footRight - footLeft + 1;
  if (footW < 8 || maxBot < 0) return false;
  // Estimate any uniform mask feather width from the top edge of the cutout (where cast shadows never lie).
  const topRims: number[] = [];
  for (let gx = footLeft; gx <= footRight; gx += 1) {
    if (solidTop[gx]! < gh && softTop[gx]! <= solidTop[gx]!) topRims.push(solidTop[gx]! - softTop[gx]!);
  }
  topRims.sort((a, b) => a - b);
  const topRim = topRims.length ? topRims[Math.floor(topRims.length * 0.75)]! : 0;
  // Ignore the tight edge-feather band (`<= 4 px` or `topRim + 2`) right along the solid silhouette so a dark
  // feathered cutout edge is never mistaken for a cast shadow.
  const featherSkip = Math.max(4, Math.ceil(topRim) + 2);
  const reach = Math.max(featherSkip + 4, Math.round(footW * 0.24));
  let softDark = 0;
  for (let gx = Math.max(0, footLeft - reach); gx <= Math.min(gw - 1, footRight + reach); gx += 1) {
    const bot = solidBot[gx]!;
    // Side columns past the solid foot also skip `featherSkip` horizontally so side feathering never counts.
    if (bot < 0 && gx >= footLeft - featherSkip && gx <= footRight + featherSkip) continue;
    const startY = bot >= 0 ? bot + featherSkip + 1 : Math.max(0, Math.round(maxBot - reach * 0.5));
    const endY = Math.min(gh - 1, (bot >= 0 ? bot : maxBot) + reach);
    for (let gy = startY; gy <= endY; gy += 1) {
      if (softGrid[gy * gw + gx]) softDark += 1;
    }
  }
  return softDark >= Math.max(18, footW * 1.2);
}

/** Whether `ground` already carries a cast shadow along the document-space foot points `foot` on a `canvas`-sized document. */
export function groundHasFootShadow(ground: Sample, canvas: { readonly w: number; readonly h: number }, foot: readonly { readonly x: number; readonly y: number }[]): boolean {
  if (foot.length < 2) return false;
  const sx = ground.width / canvas.w, sy = ground.height / canvas.h;
  const scaled = foot.map((p) => ({ x: p.x * sx, y: p.y * sy }));
  return readFootShadow(ground, scaled).hasShadow;
}

/** A transient document with only the visible layers strictly beneath `target`, or null when nothing lies beneath it. */
export function documentBelowLayer(source: Document, target: Layer): Document | null {
  const at = source.layers.indexOf(target);
  if (at <= 0) return null;
  if (!source.layers.some((layer, index) => index < at && layer.type !== 'group' && layer.visible && layer.opacity > 0.02)) return null;
  return {
    ...source,
    selection: null,
    revision: nextTransientRenderRevision(source.revision),
    layers: source.layers.map((layer, index) => (index >= at && layer.type !== 'group' ? { ...layer, visible: false } : layer)),
  };
}

/**
 * Whether `target` already has a shadow—either a visible shadow layer right beneath it (from a prior Add Contact
 * Shadow, Project Method, or Add from Another Photo), a soft dark neutral shadow preserved inside its own cutout
 * pixels, or a cast shadow already sitting on the ground beneath its feet.
 */
export function hasExistingContactShadow(
  source: Pick<Document, 'layers' | 'width' | 'height'>,
  target: Layer,
  pixels: Sample,
  mask: Sample | null,
  ground?: Sample | null,
  shadow?: ContactShadow | null,
): boolean {
  const beside = source.layers.filter((layer) => layer.parentId === target.parentId);
  const below = beside[beside.indexOf(target) - 1];
  const shadowPrefix = CONTACT_SHADOW_COPY.layer.toLowerCase();
  if (below && below.visible && below.opacity > 0.02 && below.name.toLowerCase().startsWith(shadowPrefix)) {
    return true;
  }
  if (hasPreservedCutoutShadow(target, pixels, mask)) return true;
  if (ground && shadow) {
    const y = shadow.rect.y + shadow.rect.h * 0.5;
    const foot = [{ x: shadow.rect.x, y }, { x: shadow.rect.x + shadow.rect.w, y }];
    if (groundHasFootShadow(ground, { w: source.width, h: source.height }, foot)) return true;
  }
  return false;
}

/** No floor reaches higher than this share of the photo's height, unless it is seen from right above. */
const HIGHEST_FLOOR = 0.4;
/** A base seen at an angle runs no steeper than this; what does is a stem, a leg's side or a handle. */
const STEEPEST_BASE = 0.6;
const FOOT_COLUMNS = 96;

type Spot = { readonly x: number; readonly y: number };

/** The lowest point in each column, from left to right. */
function lowerOutline(footprint: readonly Spot[]): Spot[] {
  let minX = Infinity, maxX = -Infinity;
  for (const point of footprint) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); }
  const step = Math.max(1e-6, (maxX - minX) / FOOT_COLUMNS);
  const lowest: (Spot | undefined)[] = [];
  for (const point of footprint) {
    const column = Math.min(FOOT_COLUMNS - 1, Math.floor((point.x - minX) / step));
    const known = lowest[column];
    if (!known || point.y > known.y) lowest[column] = point;
    // The outer ends of a level edge, not their column's first sample.
    else if (point.y === known.y && column === FOOT_COLUMNS - 1) lowest[column] = point.x > known.x ? point : known;
  }
  return lowest.filter((spot) => spot !== undefined);
}

/** From the lowest point outward, as a board leant against the underside would run: the last corner at either side. */
function findBase(footprint: readonly Spot[], bottom: number): { left: Spot; right: Spot } {
  const outline = lowerOutline(footprint);
  const start = outline.findIndex((spot) => spot.y === bottom);
  const reach = (direction: 1 | -1): Spot => {
    let at = start;
    for (;;) {
      let next = -1, flattest = STEEPEST_BASE;
      for (let index = at + direction; index >= 0 && index < outline.length; index += direction) {
        const slope = (outline[at]!.y - outline[index]!.y) / Math.abs(outline[index]!.x - outline[at]!.x);
        if (slope <= flattest) { flattest = slope; next = index; }
      }
      if (next < 0) return outline[at]!;
      at = next;
    }
  };
  return { left: reach(-1), right: reach(1) };
}

/**
 * Where the subject reaches down to the floor: the low points of its lower outline, each parted from the next by a rise.
 * Only the lowest third counts, so a handle, an armrest or a hanging hand is no foot.
 */
function findFeet(footprint: readonly { x: number; y: number }[], subjectHeight: number, bottom: number): { left: number; right: number; y: number }[] {
  let minX = Infinity, maxX = -Infinity;
  for (const point of footprint) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); }
  const step = Math.max(1e-6, (maxX - minX) / FOOT_COLUMNS);
  const outline = new Float64Array(FOOT_COLUMNS).fill(-Infinity);
  for (const point of footprint) {
    const column = Math.min(FOOT_COLUMNS - 1, Math.floor((point.x - minX) / step));
    outline[column] = Math.max(outline[column]!, point.y);
  }
  const rise = subjectHeight * 0.08;
  const lows: number[] = [];
  let low = -1, gap = Infinity;
  for (let column = 0; column < FOOT_COLUMNS; column++) {
    const y = outline[column]!;
    // A small subject can leave a column without a sample.
    if (y === -Infinity) continue;
    if (low < 0) {
      gap = Math.min(gap, y);
      if (y > gap + rise || lows.length === 0) low = column;
    } else if (y > outline[low]!) {
      low = column;
    } else if (y < outline[low]! - rise) {
      lows.push(low);
      low = -1;
      gap = y;
    }
  }
  if (low >= 0) lows.push(low);
  return lows.filter((column) => outline[column]! >= bottom - subjectHeight * 0.33).map((column) => {
    const y = outline[column]!;
    let first = column, last = column;
    while (first > 0 && outline[first - 1]! >= y - rise / 2) first--;
    while (last < FOOT_COLUMNS - 1 && outline[last + 1]! >= y - rise / 2) last++;
    return { left: minX + first * step, right: minX + (last + 1) * step, y };
  });
}
