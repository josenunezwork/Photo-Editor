import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { squaredDistanceTransform } from '@/lib/marketplace/morphology';
import type { BrandMarkBox, BrandMarkCorner } from '@/lib/marketplace/brandMarks';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Point } from '@/model/types';
import { cylinderWrapBounds, cylinderWrapPoint, cylinderWrapUv, type CylinderSurface, type CylinderWrap } from './cylinderSurface';
import { resampleRgbaCatmullRom } from './detailTransfer';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { detectImageSurfacePanel } from './surfaceQuadDetect';
import type { GeneralImagePixels } from './types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Placement Geometry — Canvas anchors, retained corner insets, and perspective slot fit.
//   2. Asset and Ink Preparation — Matte removal, component admission, and transparent asset bounds.
//   3. Ink and Panel Geometry — Ink envelopes, panel edge fitting, and artwork inset.
//   4. Sampling and Surface Shading — Projected sampling, print detection, illumination, and grain.
//   5. Mark Painting — Map the asset onto the destination and composite within the permitted pixels.
//   6. Clean Plate Projection and Verification — Project replacement artwork and compare its gradients.
//   7. Corner Mark Replacement — Detect detached marks, rebuild the surface, and render replacements or layers.
// Search for "── N." to jump. Readers that parse this file as text: methodLocalCatalog.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Placement Geometry ────────────────────────────────────────────────────

export { detectImageSurfacePanel } from './surfaceQuadDetect';

export type BrandMarkPlacement =
  | Readonly<{ kind: 'canvas-anchor'; corner: BrandMarkCorner; size: number; insetX: number; insetY: number }>
  | Readonly<{ kind: 'surface-quad'; corners: QuadCorners }>
  | Readonly<{ kind: 'surface-cylinder'; cylinder: CylinderSurface; wrap: CylinderWrap }>;

/** Placement kinds a saved method or catalogue recipe may name; the cylinder wrap is chosen per photo. */
export type BrandMarkPlacementKind = Exclude<BrandMarkPlacement['kind'], 'surface-cylinder'>;
export const BRAND_MARK_MAX_ASPECT_MISMATCH = 2;

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function compositeBrandMarkChannel(background: number, ink: number, alpha: number): number {
  return encodeLinear(SRGB8_TO_LINEAR[ink]! * alpha + SRGB8_TO_LINEAR[background]! * (1 - alpha));
}

export function brandMarkAnchorBox(canvas: Size, asset: Size, anchor: Extract<BrandMarkPlacement, { kind: 'canvas-anchor' }>): BrandMarkBox | null {
  if (asset.width <= 0 || asset.height <= 0) return null;
  const edge = Math.min(canvas.width, canvas.height);
  const width = Math.max(1, Math.round(edge * anchor.size));
  const height = Math.max(1, Math.round(width * asset.height / asset.width));
  const insetX = Math.round(edge * anchor.insetX);
  const insetY = Math.round(edge * anchor.insetY);
  const x = anchor.corner.endsWith('left') ? insetX : canvas.width - width - insetX;
  const y = anchor.corner.startsWith('top') ? insetY : canvas.height - height - insetY;
  if (![x, y, width, height].every(Number.isSafeInteger)
    || x < 0 || y < 0 || x + width > canvas.width || y + height > canvas.height) return null;
  return { x, y, width, height };
}

export function retainedBrandMarkBox(box: BrandMarkBox, corner: BrandMarkCorner, source: Size, target: Size): BrandMarkBox | null {
  const scale = Math.min(1, target.width / source.width, target.height / source.height);
  const width = Math.round(box.width * scale), height = Math.round(box.height * scale);
  const left = corner.endsWith('left'), top = corner.startsWith('top');
  const insetX = Math.round((left ? box.x : source.width - box.x - box.width) * scale);
  const insetY = Math.round((top ? box.y : source.height - box.y - box.height) * scale);
  const x = left ? insetX : target.width - width - insetX;
  const y = top ? insetY : target.height - height - insetY;
  if (width < 1 || height < 1 || x < 0 || y < 0 || x + width > target.width || y + height > target.height) return null;
  return { x, y, width, height };
}

export function brandMarkBoxCorners({ x, y, width, height }: BrandMarkBox): QuadCorners {
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
}

export function fitBrandMarkToSlot(
  asset: Size, corners: QuadCorners,
): { readonly kind: 'fit'; readonly corners: QuadCorners } | { readonly kind: 'aspect-mismatch' | 'invalid' } {
  const [tl, tr, br, bl] = corners;
  const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  const width = distance(tl, tr) + distance(bl, br);
  const height = distance(tl, bl) + distance(tr, br);
  const relativeAspect = asset.width * height / (asset.height * width);
  const project = homographyFromUnitSquare(corners);
  if (!project || !Number.isFinite(relativeAspect) || relativeAspect <= 0) return { kind: 'invalid' };
  if (relativeAspect > BRAND_MARK_MAX_ASPECT_MISMATCH || relativeAspect < 1 / BRAND_MARK_MAX_ASPECT_MISMATCH) {
    return { kind: 'aspect-mismatch' };
  }
  if (relativeAspect === 1) return { kind: 'fit', corners };

  // Fit in the slot's rectified plane so the centered artwork follows the same perspective.
  const x = (1 - Math.min(1, relativeAspect)) / 2;
  const y = (1 - Math.min(1, 1 / relativeAspect)) / 2;
  const topLeft = applyHomography(project, { x, y });
  const topRight = applyHomography(project, { x: 1 - x, y });
  const bottomRight = applyHomography(project, { x: 1 - x, y: 1 - y });
  const bottomLeft = applyHomography(project, { x, y: 1 - y });
  if (!topLeft || !topRight || !bottomRight || !bottomLeft) return { kind: 'invalid' };
  return { kind: 'fit', corners: [topLeft, topRight, bottomRight, bottomLeft] };
}

// ── 2. Asset and Ink Preparation ─────────────────────────────────────────────

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

function keySolidBorder(image: RgbaImage): Uint8Array | null {
  const { width, height, data } = image;
  const border: number[] = [];
  for (let x = 0; x < width; x++) {
    border.push(x * 4, ((height - 1) * width + x) * 4);
  }
  for (let y = 1; y < height - 1; y++) {
    border.push(y * width * 4, (y * width + width - 1) * 4);
  }
  const matte = [0, 1, 2].map(c => median(border.map(i => data[i + c]!)));
  const nearMatte = (i: number, tolerance: number) => Math.abs(data[i]! - matte[0]!) <= tolerance
    && Math.abs(data[i + 1]! - matte[1]!) <= tolerance && Math.abs(data[i + 2]! - matte[2]!) <= tolerance;
  if (border.filter(i => nearMatte(i, 10)).length < 0.85 * border.length) return null;

  const background = matte.map(byte => SRGB8_TO_LINEAR[byte]!);
  const keyed = new Uint8Array(data.length);
  let clear = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (nearMatte(i, 4)) {
      clear++;
      continue;
    }
    // The smallest valid alpha is the coverage at which all unmixed channels fit in gamut.
    let coverage = 0;
    for (let c = 0; c < 3; c++) {
      const base = background[c]!;
      const delta = SRGB8_TO_LINEAR[data[i + c]!]! - base;
      coverage = Math.max(coverage, delta < 0 ? -delta / base : delta > 0 ? delta / (1 - base) : 0);
    }
    keyed[i + 3] = Math.round(255 * coverage);
    for (let c = 0; c < 3; c++) {
      const base = background[c]!;
      keyed[i + c] = encodeLinear(base + (SRGB8_TO_LINEAR[data[i + c]!]! - base) / coverage);
    }
  }
  return clear >= width * height * 0.1 ? keyed : null;
}

/** Reject isolated components smaller than a stroke, preserving authored ink and its coverage elsewhere. */
export function admitBrandMarkInk({ width, height }: Size, ink: Uint8Array): Uint8Array {
  const { labels, components } = labelComponents(ink, width, height);
  if (components.length < 2) return ink;
  const largest = components.reduce((max, component) => Math.max(max, component.pixels), 0);
  const perimeters = new Uint32Array(components.length + 1);
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    if (!label) continue;
    const x = i % width;
    perimeters[label] += Number(x === 0 || labels[i - 1] !== label)
      + Number(x === width - 1 || labels[i + 1] !== label)
      + Number(labels[i - width] !== label) + Number(labels[i + width] !== label);
  }
  // Twice area over perimeter approximates stroke width for long strokes.
  // The median of the substantial components keeps dust and punctuation out of the estimate.
  const stroke = median(components.filter(component => component.pixels >= largest / 4)
    .map(component => 2 * component.pixels / perimeters[component.id]!));
  const undersized = new Uint8Array(components.length + 1);
  for (const component of components) {
    if (component.pixels < largest && component.pixels < stroke * stroke
      && Math.max(component.box.width, component.box.height) < stroke) undersized[component.id] = 1;
  }
  if (!undersized.some(Boolean)) return ink;

  // Give a detached dot or accent the support of nearby main ink, without letting a trail of specks
  // support itself. Distance to actual pixels also works in open areas inside a broad component's box.
  const support = Uint8Array.from(labels, label => label && !undersized[label] ? 1 : 0);
  const distance = squaredDistanceTransform(support, width, height);
  const clearanceSquared = 4 * stroke * stroke;
  const rejected = undersized.slice();
  for (let i = 0; i < labels.length; i++) {
    if (distance[i]! <= clearanceSquared) rejected[labels[i]!] = 0;
  }
  return rejected.some(Boolean) ? Uint8Array.from(ink, (alpha, i) => rejected[labels[i]!] ? 0 : alpha) : ink;
}

/** Preserve authored transparency and remove a uniform opaque matte in linear light. */
export function prepareBrandMark(image: RgbaImage): RgbaImage | null {
  const { width, height } = image;
  if (width < 1 || height < 1 || image.data.length !== width * height * 4) return null;
  let opaque = true;
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] !== 255) { opaque = false; break; }
  const keyed = opaque ? keySolidBorder(image) : image.data;
  if (!keyed) return null;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = keyed[i * 4 + 3]!;
  const admitted = admitBrandMarkInk(image, alpha);
  const data = admitted === alpha ? keyed : keyed.slice();
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!admitted[i]) {
      if (alpha[i]) data[i * 4 + 3] = 0;
      continue;
    }
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  if (right <= left || bottom <= top) return null;
  const w = right - left, h = bottom - top;
  if (w === width && h === height) return { width, height, data };
  const trimmed = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const start = ((top + row) * width + left) * 4;
    trimmed.set(data.subarray(start, start + w * 4), row * w * 4);
  }
  return { width: w, height: h, data: trimmed };
}

export function prepareBrandMarkPixels(pixels: GeneralImagePixels | undefined): GeneralImagePixels | null {
  const data = pixels && decodeGeneralImagePixels(pixels);
  const asset = pixels && data && prepareBrandMark({ ...pixels, data });
  return asset ? encodeGeneralImagePixels(asset.width, asset.height, asset.data) : null;
}

// ── 3. Ink and Panel Geometry ─────────────────────────────────────────────────

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function hullHalf(points: readonly Point[]): Point[] {
  const hull: Point[] = [];
  for (const point of points) {
    while (hull.length >= 2 && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, point) <= 0) hull.pop();
    hull.push(point);
  }
  hull.pop();
  return hull;
}

function hasInkAlongEdge(ink: Uint8Array, width: number, height: number, a: Point, b: Point): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy, length = Math.sqrt(lengthSquared);
  let supported = 0;
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x) - 2));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y) - 2));
  const right = Math.min(width, Math.ceil(Math.max(a.x, b.x) + 2));
  const bottom = Math.min(height, Math.ceil(Math.max(a.y, b.y) + 2));
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    if (!ink[y * width + x]) continue;
    const px = x + 0.5 - a.x, py = y + 0.5 - a.y;
    if (Math.abs(px * dy - py * dx) > 2 * length) continue;
    const along = (px * dx + py * dy) / lengthSquared;
    if (along >= 0.2 && along < 0.8) supported |= 1 << Math.floor(along * 5);
    if ((supported & 0b01110) === 0b01110) return true;
  }
  return false;
}

/** Derive the visible ink envelope from four supported edges, falling back to the measured ink bounds. */
export function brandMarkInkCorners(box: BrandMarkBox, ink: Uint8Array): QuadCorners | null {
  return inkEnvelopeCorners(box, ink, false);
}

function inkEnvelopeCorners(box: BrandMarkBox, ink: Uint8Array, panel: boolean): QuadCorners | null {
  const points: Point[] = [];
  let left = box.width, right = 0, top = box.height, bottom = 0;
  for (let y = 0; y < box.height; y++) {
    let a = box.width, b = 0;
    for (let x = 0; x < box.width; x++) {
      if (!ink[y * box.width + x]) continue;
      a = Math.min(a, x);
      b = Math.max(b, x + 1);
    }
    if (a >= b) continue;
    left = Math.min(left, a);
    right = Math.max(right, b);
    top = Math.min(top, y);
    bottom = y + 1;
    points.push({ x: a, y }, { x: b, y }, { x: a, y: y + 1 }, { x: b, y: y + 1 });
  }
  if (left >= right || top >= bottom) return null;
  const offset = (p: Point) => ({ x: p.x + box.x, y: p.y + box.y });
  const bounds = brandMarkBoxCorners({ x: box.x + left, y: box.y + top, width: right - left, height: bottom - top });
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const hull = [...hullHalf(points), ...hullHalf(points.reverse())];
  const outline = panel ? [] : hull.slice();
  while (hull.length > 4) {
    let index = 0, minimum = Infinity;
    for (let i = 0; i < hull.length; i++) {
      const area = cross(hull[(i + hull.length - 1) % hull.length]!, hull[i]!, hull[(i + 1) % hull.length]!);
      if (area < minimum) { minimum = area; index = i; }
    }
    hull.splice(index, 1);
  }
  if (hull.length !== 4) return bounds;
  // Each edge must describe the outer ink envelope to raster precision. Brevity
  // of an individual stroke or an outlying glyph must not determine perspective.
  for (let i = 0; !panel && i < 4; i++) {
    const a = hull[i]!, b = hull[(i + 1) % 4]!;
    const length = Math.hypot(a.x - b.x, a.y - b.y);
    if (length < 3 || outline.some(p => cross(a, b, p) < -2 * length)
      || !hasInkAlongEdge(ink, box.width, box.height, a, b)) return bounds;
  }
  // A wordmark follows its long edges. A panel may be any aspect ratio, so
  // use the more horizontal pair before assigning left and right.
  const length = (i: number) => {
    const a = hull[i]!, b = hull[(i + 1) % 4]!;
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const horizontal = (i: number) => Math.abs(hull[i]!.x - hull[(i + 1) % 4]!.x) / length(i);
  const direction = panel ? horizontal : length;
  const topAxis = direction(0) + direction(2) >= direction(1) + direction(3) ? 0 : 1;
  const edgeHeight = (i: number) => hull[i]!.y + hull[(i + 1) % 4]!.y;
  const start = edgeHeight(topAxis) <= edgeHeight(topAxis + 2) ? topAxis : topAxis + 2;
  const a = hull[start]!, b = hull[(start + 1) % 4]!;
  if (a.x >= b.x || b.x - a.x < Math.abs(b.y - a.y)) return bounds;
  return [offset(a), offset(b), offset(hull[(start + 2) % 4]!), offset(hull[(start + 3) % 4]!)];
}

type PanelEdge = Readonly<{ normalX: number; normalY: number; offset: number }>;

function fitPanelEdge(mask: Uint8Array, { width, height }: Size, search: Size, start: Point, end: Point): PanelEdge | null {
  const dx = end.x - start.x, dy = end.y - start.y;
  const acrossRows = Math.abs(dx) < Math.abs(dy);
  const along0 = acrossRows ? start.y : start.x;
  const along1 = acrossRows ? end.y : end.x;
  const cross0 = acrossRows ? start.x : start.y;
  const cross1 = acrossRows ? end.x : end.y;
  const alongLength = Math.abs(along1 - along0);
  if (alongLength < 8) return null;
  const first = Math.max(0, Math.ceil(Math.min(along0, along1) + alongLength * 0.1 - 0.5));
  const last = Math.min(acrossRows ? height : width, Math.floor(Math.max(along0, along1) - alongLength * 0.1 - 0.5) + 1);
  const crossLimit = acrossRows ? width : height;
  const inward = Math.sign(acrossRows ? -dy : dx);
  // The discrete hull may pick a run endpoint several pixels from the
  // intersection of two almost axis-aligned edges.
  const radius = acrossRows ? search.width : search.height;
  let count = 0, sumX = 0, sumY = 0, sumXX = 0, sumXY = 0, sumYY = 0;
  for (let s = first; s < last; s++) {
    const along = s + 0.5 - along0;
    const predicted = cross0 + (cross1 - cross0) * along / (along1 - along0);
    let match = Infinity;
    const firstCross = Math.max(1, Math.ceil(predicted - radius));
    const lastCross = Math.min(crossLimit - 1, Math.floor(predicted + radius));
    for (let t = inward > 0 ? firstCross : lastCross; t >= firstCross && t <= lastCross; t += inward) {
      const inner = inward > 0 ? t : t - 1;
      const outer = inward > 0 ? t - 1 : t;
      const inside = acrossRows ? s * width + inner : inner * width + s;
      const outside = acrossRows ? s * width + outer : outer * width + s;
      if (mask[inside] === 255 && mask[outside] === 0) {
        match = t;
        break;
      }
    }
    if (!Number.isFinite(match)) continue;
    const across = match - cross0;
    count++;
    sumX += along;
    sumY += across;
    sumXX += along * along;
    sumXY += along * across;
    sumYY += across * across;
  }
  if (count < Math.max(4, (last - first) * 0.85)) return null;
  const covariance = sumXY - sumX * sumY / count;
  const slope = covariance / (sumXX - sumX * sumX / count);
  const meanErrorSquared = (sumYY - sumY * sumY / count - slope * covariance) / count;
  if (!Number.isFinite(meanErrorSquared) || meanErrorSquared > 0.36) return null;
  const intercept = cross0 + (sumY - slope * sumX) / count - slope * along0;
  return acrossRows ? { normalX: 1, normalY: -slope, offset: intercept }
    : { normalX: -slope, normalY: 1, offset: intercept };
}

function panelCorner(a: PanelEdge, b: PanelEdge): Point {
  const determinant = a.normalX * b.normalY - b.normalX * a.normalY;
  return {
    x: (a.offset * b.normalY - b.offset * a.normalY) / determinant,
    y: (a.normalX * b.offset - b.normalX * a.offset) / determinant,
  };
}

/** Use all four measured matte edges. An aligned or incomplete region carries no perspective evidence. */
export function measureSurfacePanel(size: Size, mask: Uint8Array, box: BrandMarkBox): QuadCorners | null {
  if (box.width < 12 || box.height < 12) return null;
  const bounds = brandMarkBoxCorners(box);
  const leftPixel = box.x, rightPixel = box.x + box.width - 1;
  const topRow = box.y * size.width, bottomRow = (box.y + box.height - 1) * size.width;
  if ([topRow + leftPixel, topRow + rightPixel, bottomRow + leftPixel, bottomRow + rightPixel]
    .every(index => mask[index] === 255)) return null;
  const bounded = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    const offset = (box.y + y) * size.width + box.x;
    bounded.set(mask.subarray(offset, offset + box.width), y * box.width);
  }
  const initial = inkEnvelopeCorners(box, bounded, true);
  if (!initial || initial.every((p, i) => Math.hypot(p.x - bounds[i]!.x, p.y - bounds[i]!.y) < 2)) return null;
  const search = { width: Math.max(4, box.width * 0.08), height: Math.max(4, box.height * 0.08) };
  const top = fitPanelEdge(mask, size, search, initial[0], initial[1]);
  const right = fitPanelEdge(mask, size, search, initial[1], initial[2]);
  const bottom = fitPanelEdge(mask, size, search, initial[2], initial[3]);
  const left = fitPanelEdge(mask, size, search, initial[3], initial[0]);
  if (!top || !right || !bottom || !left) return null;
  const corners: QuadCorners = [panelCorner(left, top), panelCorner(top, right), panelCorner(right, bottom), panelCorner(bottom, left)];
  if (!homographyFromUnitSquare(corners)
    || corners.some((p, i) => Math.abs(p.x - initial[i]!.x) > search.width || Math.abs(p.y - initial[i]!.y) > search.height)
    || corners.every((p, i) => Math.hypot(p.x - bounds[i]!.x, p.y - bounds[i]!.y) < 2)) return null;
  return corners;
}

/**
 * Resolves a tilted 4-edge planar surface quad from the matte first, then from image gradients
 * inside an axis-aligned or notched box selection. Returns `null` when neither carries
 * confident tilted-surface evidence.
 */
export function resolveSurfacePanel(source: RgbaImage, mask: Uint8Array, box: BrandMarkBox): QuadCorners | null {
  return measureSurfacePanel(source, mask, box) ?? detectImageSurfacePanel(source, mask, box);
}

export function fitSurfaceArtwork(asset: Size, corners: QuadCorners, insetPx: number): QuadCorners | null {
  const [tl, tr, br, bl] = corners;
  const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  const width = (distance(tl, tr) + distance(bl, br)) / 2;
  const height = (distance(tl, bl) + distance(tr, br)) / 2;
  // Inset relative to the shorter opposing edge so even the foreshortened end clears the matte.
  const insetX = insetPx / Math.min(distance(tl, tr), distance(bl, br));
  const insetY = insetPx / Math.min(distance(tl, bl), distance(tr, br));
  const scale = Math.min(width * (1 - 2 * insetX) / asset.width, height * (1 - 2 * insetY) / asset.height);
  const project = homographyFromUnitSquare(corners);
  if (!project || !Number.isFinite(scale) || scale <= 0) return null;
  const x = (1 - asset.width * scale / width) / 2;
  const y = (1 - asset.height * scale / height) / 2;
  const a = applyHomography(project, { x, y });
  const b = applyHomography(project, { x: 1 - x, y });
  const c = applyHomography(project, { x: 1 - x, y: 1 - y });
  const d = applyHomography(project, { x, y: 1 - y });
  return a && b && c && d ? [a, b, c, d] : null;
}

/**
 * The footprint of an old mark inside a measured panel, as a perspective-locked sub-quad,
 * when that footprint is a small part of the panel (a nameplate on a door). Returns null
 * when the mark spans at least half the panel or is too small to trust, so full-panel
 * replacements keep fitting the whole panel.
 */
export function oldMarkSubQuad(panel: QuadCorners, mask: Uint8Array, width: number, height: number): QuadCorners | null {
  const project = homographyFromUnitSquare(panel);
  const inverse = project ? invertHomography(project) : null;
  if (!project || !inverse || mask.length !== width * height) return null;
  let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (mask[y * width + x]! === 0) continue;
    const uv = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
    if (!uv) continue;
    uMin = Math.min(uMin, uv.x); uMax = Math.max(uMax, uv.x);
    vMin = Math.min(vMin, uv.y); vMax = Math.max(vMax, uv.y);
  }
  if (!Number.isFinite(uMin)) return null;
  uMin = Math.max(0, uMin); vMin = Math.max(0, vMin);
  uMax = Math.min(1, uMax); vMax = Math.min(1, vMax);
  const du = uMax - uMin, dv = vMax - vMin;
  if (du < 0.06 || dv < 0.04 || du * dv >= 0.5) return null;
  const a = applyHomography(project, { x: uMin, y: vMin });
  const b = applyHomography(project, { x: uMax, y: vMin });
  const c = applyHomography(project, { x: uMax, y: vMax });
  const d = applyHomography(project, { x: uMin, y: vMax });
  return a && b && c && d ? [a, b, c, d] : null;
}

// ── 4. Sampling and Surface Shading ───────────────────────────────────────────

function cubicWeight(index: number, t: number): number {
  const d = Math.abs(index - t);
  if (d < 1) return ((1.5 * d - 2.5) * d) * d + 1;
  if (d < 2) return ((-0.5 * d + 2.5) * d - 4) * d + 2;
  return 0;
}

function sampleMark(asset: RgbaImage, x: number, y: number, sum: Float64Array, sample: Float64Array): void {
  const ix = Math.floor(x), iy = Math.floor(y);
  sample.fill(0);
  for (let dy = -1; dy <= 2; dy++) {
    const row = clamp(iy + dy, 0, asset.height - 1) * asset.width;
    const wy = cubicWeight(iy + dy, y);
    for (let dx = -1; dx <= 2; dx++) {
      const p = (row + clamp(ix + dx, 0, asset.width - 1)) * 4;
      const weight = wy * cubicWeight(ix + dx, x) * asset.data[p + 3]! / 255;
      for (let c = 0; c < 3; c++) sample[c] += weight * SRGB8_TO_LINEAR[asset.data[p + c]!]!;
      sample[3] += weight;
    }
  }
  const alpha = clamp(sample[3]!);
  for (let c = 0; c < 3; c++) sum[c] += clamp(sample[c]!, 0, alpha);
  sum[3] += alpha;
}

function surfaceMean(source: RgbaImage, x: number, y: number, radius: number, out: Float64Array): void {
  out.fill(0);
  let count = 0;
  for (let dy = -radius; dy <= radius; dy += radius) for (let dx = -radius; dx <= radius; dx += radius) {
    const offset = (clamp(y + dy, 0, source.height - 1) * source.width + clamp(x + dx, 0, source.width - 1)) * 4;
    if (source.data[offset + 3]! < 240) continue;
    count++;
    for (let c = 0; c < 3; c++) out[c] += SRGB8_TO_LINEAR[source.data[offset + c]!]!;
  }
  if (count) for (let c = 0; c < 3; c++) out[c] /= count;
}

function sampleMarkBilinear(asset: RgbaImage, x: number, y: number, sum: Float64Array): void {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  for (let dy = 0; dy <= 1; dy++) {
    const yy = iy + dy;
    if (yy < 0 || yy >= asset.height) continue;
    const wy = dy === 0 ? 1 - fy : fy;
    const row = yy * asset.width;
    for (let dx = 0; dx <= 1; dx++) {
      const xx = ix + dx;
      if (xx < 0 || xx >= asset.width) continue;
      const p = (row + xx) * 4;
      const alpha = asset.data[p + 3]! / 255;
      if (alpha === 0) continue;
      const weight = wy * (dx === 0 ? 1 - fx : fx) * alpha;
      for (let c = 0; c < 3; c++) sum[c] += weight * SRGB8_TO_LINEAR[asset.data[p + c]!]!;
      sum[3] += weight;
    }
  }
}

function gaussianBlurSeparable(field: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let d = -radius; d <= radius; d++) {
    const w = Math.exp(-0.5 * (d / sigma) ** 2);
    kernel[d + radius] = w;
    total += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / total;
  const reflect = (i: number, limit: number) => {
    let p = i;
    while (p < 0 || p >= limit) p = p < 0 ? -p - 1 : limit * 2 - 1 - p;
    return p;
  };
  const temp = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let d = -radius; d <= radius; d++) acc += field[row + reflect(x + d, width)]! * kernel[d + radius]!;
      temp[row + x] = acc;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let d = -radius; d <= radius; d++) acc += temp[reflect(y + d, height) * width + x]! * kernel[d + radius]!;
      out[y * width + x] = acc;
    }
  }
  return out;
}

type SurfaceFinish = 'print' | 'decal';

const substrateChromaCounts = { reached: 0, bypassed: 0 };

export function getSubstrateChromaCounts(): Readonly<typeof substrateChromaCounts> {
  return { ...substrateChromaCounts };
}

/** Writes the artwork coordinate of an image point to `out[0..1]`; false when it projects behind the surface. */
type SurfaceMap = (px: number, py: number, out: Float64Array) => boolean;
type SurfaceInk = { map: SurfaceMap; asset: RgbaImage };

function homographyMap(h: NonNullable<ReturnType<typeof invertHomography>>): SurfaceMap {
  return (px, py, out) => {
    const w = h[6] * px + h[7] * py + h[8];
    out[0] = (h[0] * px + h[1] * py + h[2]) / w;
    out[1] = (h[3] * px + h[4] * py + h[5]) / w;
    return w > 0;
  };
}

function hasInterleavedPrint(source: RgbaImage, box: BrandMarkBox, valid: Float32Array, ink: SurfaceInk): boolean {
  const { x, y, width, height } = box;
  const red = new Float32Array(valid.length).fill(-1);
  const green = new Float32Array(valid.length);
  const uv = new Float64Array(2);
  let count = 0, sr = 0, sg = 0, rr = 0, rg = 0, gg = 0;
  for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) {
    const i = v * width + u;
    if (!valid[i]) continue;
    const front = ink.map(x + u + 0.5, y + v + 0.5, uv);
    const a = uv[0]!, b = uv[1]!;
    if (!front || a < 0 || a >= 1 || b < 0 || b >= 1) continue;
    const alpha = ink.asset.data[(Math.floor(b * ink.asset.height) * ink.asset.width
      + Math.floor(a * ink.asset.width)) * 4 + 3]!;
    if (alpha < 128) continue;
    const p = ((y + v) * source.width + x + u) * 4;
    const r = SRGB8_TO_LINEAR[source.data[p]!]!;
    const g = SRGB8_TO_LINEAR[source.data[p + 1]!]!;
    const sum = r + g + SRGB8_TO_LINEAR[source.data[p + 2]!]!;
    // Near-black quantization is not reliable evidence of a second print colour.
    if (sum < 0.03) continue;
    const cr = r / sum, cg = g / sum;
    red[i] = cr;
    green[i] = cg;
    count++;
    sr += cr; sg += cg; rr += cr * cr; rg += cr * cg; gg += cg * cg;
  }
  if (count < 64) return false;
  const vr = rr / count - (sr / count) ** 2;
  const vg = gg / count - (sg / count) ** 2;
  const cov = rg / count - sr * sg / (count * count);
  const spread = Math.hypot(vr - vg, 2 * cov);
  const minorVariance = (vr + vg - spread) / 2;
  const majorVariance = (vr + vg + spread) / 2;
  // Shading one material follows one chroma axis with little spread along it. A
  // two-colour print also lies on one axis (any mix of two colours is collinear in
  // chromaticity) but spreads widely along it; the repeated-transition test below
  // separates that from a few broad material joins.
  if (minorVariance < 0.02 ** 2 && majorVariance < 0.05 ** 2) return false;
  for (const horizontal of [true, false]) {
    const lines = horizontal ? height : width;
    const length = horizontal ? width : height;
    let eligible = 0, repeated = 0;
    for (let line = 0; line < lines; line++) {
      let previousRed = -1, previousGreen = 0, changes = 0, samples = 0;
      for (let step = 0; step < length; step++) {
        const i = horizontal ? line * width + step : step * width + line;
        if (red[i]! < 0) { previousRed = -1; continue; }
        samples++;
        if (previousRed < 0 || Math.hypot(red[i]! - previousRed, green[i]! - previousGreen) >= 0.09) {
          if (previousRed >= 0) changes++;
          previousRed = red[i]!;
          previousGreen = green[i]!;
        }
      }
      if (samples >= 8) {
        eligible++;
        if (changes >= 4) repeated++;
      }
    }
    // A few broad joins are material boundaries, not interleaved printed marks.
    if (eligible >= 8 && repeated / eligible >= 0.25) return true;
  }
  return false;
}

function measureSubstrateInliers(source: RgbaImage, box: BrandMarkBox, valid: Float32Array, count: number) {
  const red = new Float32Array(count);
  const green = new Float32Array(count);
  const { x, y, width } = box;

  const scan = (visit: (i: number, r: number, g: number) => void) => {
    for (let i = 0; i < valid.length; i++) {
      if (!valid[i]) continue;
      const p = ((y + Math.floor(i / width)) * source.width + x + i % width) * 4;
      const r = SRGB8_TO_LINEAR[source.data[p]!]!;
      const g = SRGB8_TO_LINEAR[source.data[p + 1]!]!;
      const sum = r + g + SRGB8_TO_LINEAR[source.data[p + 2]!]!;
      visit(i, sum ? r / sum : 1 / 3, sum ? g / sum : 1 / 3);
    }
  };
  let sample = 0;
  scan((_i, r, g) => {
    red[sample] = r;
    green[sample] = g;
    sample++;
  });
  const medianRed = red.sort()[count >> 1]!;
  const medianGreen = green.sort()[count >> 1]!;
  const mask = new Float32Array(valid.length);
  let inlierCount = 0;
  scan((i, r, g) => {
    if (Math.abs(r - medianRed) + Math.abs(g - medianGreen) <= 0.045) {
      mask[i] = 1;
      inlierCount++;
    }
  });
  return { mask, count: inlierCount };
}

function fitSubstratePlane(
  luma: Float32Array, inliers: Float32Array, width: number, height: number, count: number, reference: number,
): (u: number, v: number) => number {
  const residuals = new Float32Array(count);
  let intercept = reference, lateral = 0, vertical = 0;
  let cutoff = Infinity;

  // Start with least squares, then refit twice with Huber weights so a few
  // same-chroma marks cannot determine the light under missing substrate.
  for (let iteration = 0; iteration <= 2; iteration++) {
    let weight = 0, sx = 0, sy = 0, sz = 0, xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
    for (let i = 0; i < inliers.length; i++) {
      if (!inliers[i]) continue;
      const x = (i % width) / width, y = Math.floor(i / width) / height, z = luma[i]!;
      const residual = Math.abs(z - (intercept + lateral * x + vertical * y));
      const w = iteration === 0 ? 1 : Math.min(1, cutoff / Math.max(1e-9, residual));
      weight += w;
      sx += w * x;
      sy += w * y;
      sz += w * z;
      xx += w * x * x;
      xy += w * x * y;
      yy += w * y * y;
      xz += w * x * z;
      yz += w * y * z;
    }
    if (weight === 0) break;
    const varX = xx - sx * sx / weight, varY = yy - sy * sy / weight;
    const covXY = xy - sx * sy / weight;
    const det = varX * varY - covXY * covXY;
    if (det <= 1e-9 * weight * weight) break;
    const covXZ = xz - sx * sz / weight, covYZ = yz - sy * sz / weight;
    lateral = (covXZ * varY - covYZ * covXY) / det;
    vertical = (covYZ * varX - covXZ * covXY) / det;
    intercept = (sz - lateral * sx - vertical * sy) / weight;

    if (iteration === 2) break;
    // MAD is measured on the fitted residuals, before computing the next weights.
    let sample = 0;
    for (let i = 0; i < inliers.length; i++) {
      if (inliers[i]) residuals[sample++] = Math.abs(luma[i]! - (intercept
        + lateral * (i % width) / width + vertical * Math.floor(i / width) / height));
    }
    cutoff = 1.345 * Math.max(0.005, 1.4826 * residuals.sort()[count >> 1]!);
  }
  return (u, v) => clamp(intercept + lateral * u / width + vertical * v / height);
}

function measureSurfaceLight(
  source: RgbaImage,
  box: BrandMarkBox,
  allowed: Uint8Array,
  panelCorners: QuadCorners | undefined,
  ink: SurfaceInk,
) {
  const { x, y, width, height } = box;
  const valid = new Float32Array(width * height);
  const observed = new Float32Array(valid.length);
  const edges = panelCorners
    ? [0, 1, 2, 3].map(i => {
        const a = panelCorners[i]!;
        const b = panelCorners[(i + 1) % 4]!;
        return { ax: a.x, ay: a.y, dx: b.x - a.x, dy: b.y - a.y };
      })
    : null;
  let sum = 0, count = 0;
  let minU = width, maxU = -1, minV = height, maxV = -1;
  for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) {
    const i = v * width + u;
    const pixel = (y + v) * source.width + x + u;
    if (allowed[pixel] !== 255 || source.data[pixel * 4 + 3] !== 255) continue;
    if (edges) {
      const px = x + u + 0.5;
      const py = y + v + 0.5;
      let inside = true;
      for (let e = 0; e < 4; e++) {
        const edge = edges[e]!;
        if (edge.dx * (py - edge.ay) - edge.dy * (px - edge.ax) < 0) {
          inside = false;
          break;
        }
      }
      if (!inside) continue;
    }
    valid[i] = 1;
    const l = linearPixelLuma(source, x + u, y + v);
    observed[i] = l;
    sum += l;
    count++;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  // Smooth incident illumination across the panel without edge-locking onto
  // underlying print or scratches, and isolate pixel-scale micro-grain separately.
  const panelWidth = edges && maxU >= minU ? maxU - minU + 1 : width;
  const panelHeight = edges && maxV >= minV ? maxV - minV + 1 : height;
  const lightSigma = Math.max(2, Math.min(panelWidth, panelHeight) / 24);
  const substrate = count >= 64 ? measureSubstrateInliers(source, box, valid, count) : null;
  if (substrate && substrate.count >= 64 && substrate.count / count < 0.85 && hasInterleavedPrint(source, box, valid, ink)) {
    substrateChromaCounts.reached++;
    const inliers = substrate.mask;
    let inlierSum = 0;
    for (let i = 0; i < observed.length; i++) {
      if (inliers[i]) inlierSum += observed[i]!;
      else observed[i] = 0;
    }
    let reference = substrate.count ? inlierSum / substrate.count : 0;
    let plane = fitSubstratePlane(observed, inliers, width, height, substrate.count, reference);
    // Chroma alone admits dark outlines printed in the substrate's hue. Reject
    // their robust plane residual before either light or grain can transfer them.
    const residuals = new Float32Array(substrate.count);
    let sample = 0;
    for (let i = 0; i < inliers.length; i++) {
      if (inliers[i]) residuals[sample++] = observed[i]! - plane(i % width, Math.floor(i / width));
    }
    const medianResidual = residuals.sort()[substrate.count >> 1]!;
    for (let i = 0; i < residuals.length; i++) residuals[i] = Math.abs(residuals[i]! - medianResidual);
    const tolerance = 3 * Math.max(0.005, 1.4826 * residuals.sort()[substrate.count >> 1]!);
    let retained = 0;
    inlierSum = 0;
    for (let i = 0; i < inliers.length; i++) {
      if (inliers[i] && Math.abs(observed[i]! - plane(i % width, Math.floor(i / width)) - medianResidual) > tolerance) {
        inliers[i] = 0;
        observed[i] = 0;
      }
      if (inliers[i]) { retained++; inlierSum += observed[i]!; }
    }
    if (retained) {
      reference = inlierSum / retained;
      plane = fitSubstratePlane(observed, inliers, width, height, retained, reference);
    }
    const smooth = gaussianBlurSeparable(observed, width, height, lightSigma);
    const density = gaussianBlurSeparable(inliers, width, height, lightSigma);
    const fine = gaussianBlurSeparable(observed, width, height, 1);
    const fineDensity = gaussianBlurSeparable(inliers, width, height, 1);
    const grain = new Float32Array(valid.length);
    for (let i = 0; i < valid.length; i++) {
      smooth[i] = density[i]! >= 0.25 ? smooth[i]! / density[i]! : plane(i % width, Math.floor(i / width));
      if (inliers[i]) {
        const localFine = fine[i]! / Math.max(fineDensity[i]!, 1e-6);
        grain[i] = clamp((observed[i]! - localFine) * 0.7, -0.12, 0.12);
      }
    }
    return { smooth, grain, reference };
  }
  substrateChromaCounts.bypassed++;
  const smooth = gaussianBlurSeparable(observed, width, height, lightSigma);
  const density = gaussianBlurSeparable(valid, width, height, lightSigma);
  const fine = gaussianBlurSeparable(observed, width, height, 1);
  const fineDensity = gaussianBlurSeparable(valid, width, height, 1);
  const grain = new Float32Array(valid.length);
  for (let i = 0; i < valid.length; i++) {
    if (!valid[i]) {
      smooth[i] = edges && density[i]! > 1e-6 ? smooth[i]! / density[i]! : 0;
      continue;
    }
    smooth[i] = smooth[i]! / Math.max(density[i]!, 1e-6);
    const localFine = fine[i]! / Math.max(fineDensity[i]!, 1e-6);
    grain[i] = clamp((observed[i]! - localFine) * 0.7, -0.12, 0.12);
  }
  return { smooth, grain, reference: count ? sum / count : 0 };
}

/** 2x2 structure-tensor coherence in [0, 1] of a relief map: ~1 for one dominant orientation, ~0 for isotropic residue. */
function reliefCoherence(relief: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const jxx = new Float32Array(relief.length);
  const jyy = new Float32Array(relief.length);
  const jxy = new Float32Array(relief.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const gx = (relief[y * width + Math.min(width - 1, x + 1)]! - relief[y * width + Math.max(0, x - 1)]!) / 2;
    const gy = (relief[Math.min(height - 1, y + 1) * width + x]! - relief[Math.max(0, y - 1) * width + x]!) / 2;
    jxx[i] = gx * gx;
    jyy[i] = gy * gy;
    jxy[i] = gx * gy;
  }
  const bxx = gaussianBlurSeparable(jxx, width, height, sigma);
  const byy = gaussianBlurSeparable(jyy, width, height, sigma);
  const bxy = gaussianBlurSeparable(jxy, width, height, sigma);
  const out = new Float32Array(relief.length);
  for (let i = 0; i < out.length; i++) {
    const trace = bxx[i]! + byy[i]!;
    out[i] = ((bxx[i]! - byy[i]!) ** 2 + 4 * bxy[i]! ** 2) / (trace * trace + 1e-12);
  }
  return out;
}

export interface FlatSurfaceShadingField {
  readonly width: number;
  readonly height: number;
  readonly broadShade: Float32Array;
  readonly reliefMod: Float32Array;
  readonly microGrain: Float32Array;
}

/**
 * Estimates relative illumination gradient, conformant mid-frequency surface relief, and
 * camera micro-grain for a front-on graphic placement. Returns `null` on uniform studio
 * backdrops so flat white corners stay byte-identical; gates shading and relief off across
 * multi-colour printed graphics so underlying print does not bleed through opaque stickers.
 */
export function measureFlatSurfaceShading(
  source: RgbaImage,
  box: BrandMarkBox,
  allowed: Uint8Array,
): FlatSurfaceShadingField | null {
  const { x, y, width, height } = box;
  if (width < 4 || height < 4 || x < 0 || y < 0 || x + width > source.width || y + height > source.height) return null;
  if (allowed.length !== source.width * source.height) return null;
  const countTotal = width * height;
  const valid = new Float32Array(countTotal);
  const observed = new Float32Array(countTotal);
  const crArr = new Float32Array(countTotal);
  const cgArr = new Float32Array(countTotal);
  const hasChroma = new Uint8Array(countTotal);
  let sumL = 0;
  let sumL2 = 0;
  let count = 0;
  const sampleStride = Math.max(1, Math.floor(countTotal / 4096));
  const crSamples: number[] = [];
  const cgSamples: number[] = [];

  for (let v = 0; v < height; v++) {
    const sy = y + v;
    const srcRow = sy * source.width;
    const dstRow = v * width;
    for (let u = 0; u < width; u++) {
      const i = dstRow + u;
      const pixel = srcRow + x + u;
      const p = pixel * 4;
      if (allowed[pixel] === 0 || source.data[p + 3] !== 255) continue;
      const lr = SRGB8_TO_LINEAR[source.data[p]!]!;
      const lg = SRGB8_TO_LINEAR[source.data[p + 1]!]!;
      const lb = SRGB8_TO_LINEAR[source.data[p + 2]!]!;
      const lum = luma(lr, lg, lb);
      valid[i] = 1;
      observed[i] = lum;
      sumL += lum;
      sumL2 += lum * lum;
      count++;
      const rgbSum = lr + lg + lb;
      if (rgbSum > 0.02) {
        const cr = lr / rgbSum;
        const cg = lg / rgbSum;
        crArr[i] = cr;
        cgArr[i] = cg;
        hasChroma[i] = 1;
        if ((i % sampleStride) === 0) {
          crSamples.push(cr);
          cgSamples.push(cg);
        }
      }
    }
  }
  if (count < 16) return null;
  const meanL = sumL / count;
  const lumaStd = Math.sqrt(Math.max(0, sumL2 / count - meanL * meanL));
  // Flat studio backdrops carry no real shading or grain; leave digital artwork untouched.
  if (lumaStd < 0.003) return null;

  const medCr = crSamples.length ? median(crSamples) : 1 / 3;
  const medCg = cgSamples.length ? median(cgSamples) : 1 / 3;
  const chromaDist = new Float32Array(countTotal);
  let consistentCount = 0;
  const consistentLumaSamples: number[] = [];
  for (let i = 0; i < countTotal; i++) {
    if (!valid[i]) continue;
    const dist = hasChroma[i] ? Math.abs(crArr[i]! - medCr) + Math.abs(cgArr[i]! - medCg) : 0;
    chromaDist[i] = dist;
    if (dist <= 0.045) {
      consistentCount++;
      if ((i % sampleStride) === 0) consistentLumaSamples.push(observed[i]!);
    }
  }
  const consistentFraction = consistentCount / count;
  const reference = Math.max(0.01, consistentLumaSamples.length ? median(consistentLumaSamples) : meanL);
  const uniformMaterial = consistentFraction >= 0.85;

  // Exclude discordant-chromaticity outliers (rivets, trim, printed accents) from the
  // illumination blur so high-contrast foreign colours never halo into uniform surface shading.
  const blurValid = uniformMaterial ? new Float32Array(countTotal) : valid;
  const blurObserved = uniformMaterial ? new Float32Array(countTotal) : observed;
  if (uniformMaterial) {
    for (let i = 0; i < countTotal; i++) {
      if (valid[i] && chromaDist[i]! <= 0.045) {
        blurValid[i] = 1;
        blurObserved[i] = observed[i]!;
      }
    }
  }

  const sigmaBroad = Math.max(3, Math.min(width, height) / 10);
  const sigmaFine = Math.max(0.65, Math.min(1.2, Math.min(width, height) / 140));
  const smooth = gaussianBlurSeparable(blurObserved, width, height, sigmaBroad);
  const smoothDensity = gaussianBlurSeparable(blurValid, width, height, sigmaBroad);
  const fine = gaussianBlurSeparable(blurObserved, width, height, sigmaFine);
  const fineDensity = gaussianBlurSeparable(blurValid, width, height, sigmaFine);

  const broadShade = new Float32Array(countTotal).fill(1);
  const reliefMod = new Float32Array(countTotal).fill(1);
  const microGrain = new Float32Array(countTotal);

  const relief = new Float32Array(countTotal);
  if (uniformMaterial) {
    for (let i = 0; i < countTotal; i++) {
      if (!blurValid[i] || smoothDensity[i]! <= 1e-6 || fineDensity[i]! <= 1e-6) continue;
      relief[i] = fine[i]! / fineDensity[i]! - smooth[i]! / smoothDensity[i]!;
    }
  }
  const coherence = uniformMaterial ? reliefCoherence(relief, width, height, sigmaBroad) : null;

  for (let i = 0; i < countTotal; i++) {
    if (!valid[i]) continue;
    const localSmooth = smoothDensity[i]! > 1e-6 ? smooth[i]! / smoothDensity[i]! : reference;
    const localFine = fineDensity[i]! > 1e-6 ? fine[i]! / fineDensity[i]! : observed[i]!;
    const rawGrain = observed[i]! - localFine;
    if (!uniformMaterial) {
      // On multi-colour printed surfaces, transfer only bounded sensor stipple and block print edges.
      if (Math.abs(rawGrain) <= 0.025) {
        microGrain[i] = clamp(rawGrain * 0.3, -0.008, 0.008);
      }
      continue;
    }
    const dist = chromaDist[i]!;
    const w = dist <= 0.03 ? 1 : dist >= 0.06 ? 0 : (0.06 - dist) / 0.03;
    if (w <= 0) continue;
    const rawBroad = (Math.max(0.002, localSmooth) / reference) ** 0.6;
    broadShade[i] = 1 + w * (clamp(rawBroad, 0.78, 1.18) - 1);
    const reliefRatio = (localFine - localSmooth) / Math.max(reference, 0.04);
    // Directional relief (brush lines, ribs) is real surface structure; isotropic residue
    // (an erased glyph's luminance ghost) is not, so it must not imprint on the new mark.
    const coherent = clamp((coherence![i]! - 0.25) / 0.15, 0, 1);
    reliefMod[i] = 1 + w * coherent * (clamp(1 + 0.24 * reliefRatio, 0.82, 1.14) - 1);
    microGrain[i] = w * clamp(rawGrain * 0.45, -0.025, 0.025);
  }

  return { width, height, broadShade, reliefMod, microGrain };
}

function markPolarity(asset: RgbaImage, background: number): number | null {
  let count = 0, min = 1, max = 0;
  const stride = Math.max(1, Math.floor(asset.width * asset.height / 8192));
  for (let i = 0; i < asset.width * asset.height; i += stride) {
    const offset = i * 4;
    if (asset.data[offset + 3]! < 192) continue;
    const r = asset.data[offset]!, g = asset.data[offset + 1]!, b = asset.data[offset + 2]!;
    if (Math.max(r, g, b) - Math.min(r, g, b) > 20) return null;
    const light = luma(SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!);
    min = Math.min(min, light); max = Math.max(max, light); count++;
  }
  if (!count || max - min > 0.15) return null;
  const ink = (min + max) / 2;
  if ((Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05) >= 3) return null;
  return background < 0.18 ? 0.92 : 0.012;
}

function measureRingGrain(
  source: RgbaImage,
  ring: Uint8Array,
  allowed: Uint8Array,
  box: BrandMarkBox,
): Float32Array | null {
  if (ring.length !== source.width * source.height || allowed.length !== source.width * source.height) return null;
  const { width, height, data } = source;
  const rawResiduals: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      if (ring[i]! < 128 || allowed[i]! > 0 || data[i * 4 + 3]! !== 255) continue;
      if (allowed[i - 1]! > 0 || allowed[i + 1]! > 0 || allowed[i - width]! > 0 || allowed[i + width]! > 0) continue;
      if (data[(i - 1) * 4 + 3]! !== 255 || data[(i + 1) * 4 + 3]! !== 255
        || data[(i - width) * 4 + 3]! !== 255 || data[(i + width) * 4 + 3]! !== 255) continue;
      const center = linearPixelLuma(source, x, y);
      const mean = (
        linearPixelLuma(source, x - 1, y)
        + linearPixelLuma(source, x + 1, y)
        + linearPixelLuma(source, x, y - 1)
        + linearPixelLuma(source, x, y + 1)
      ) * 0.25;
      rawResiduals.push(center - mean);
    }
  }
  if (rawResiduals.length < 32) return null;
  const absSorted = rawResiduals.map(Math.abs).sort((a, b) => a - b);
  const mad = absSorted[absSorted.length >> 1]!;
  // Reject seam or border steps in the exterior ring so only flat-surface camera grain enters the pool.
  const limit = Math.min(0.06, Math.max(0.004, 3 * 1.4826 * mad));
  const pool: number[] = [];
  for (const r of rawResiduals) {
    if (Math.abs(r) <= limit) pool.push(r);
  }
  if (pool.length < 32) return null;
  const grain = new Float32Array(box.width * box.height);
  const poolLen = pool.length;
  for (let v = 0; v < box.height; v++) {
    const sy = box.y + v;
    const row = v * box.width;
    for (let u = 0; u < box.width; u++) {
      const sx = box.x + u;
      const hash = (Math.imul(sx, 0x45d9f3b) ^ Math.imul(sy, 0x119de1f3) ^ Math.imul(sx + sy, 0x27d4eb2d)) >>> 0;
      grain[row + u] = clamp(pool[hash % poolLen]! * 0.55, -0.08, 0.08);
    }
  }
  return grain;
}

// ── 5. Mark Painting ─────────────────────────────────────────────────────────

const SCENE_CAST_RANGE: readonly [number, number] = [0.85, 1.15];
const SCENE_SHEEN_GAIN = 0.5;
const SCENE_SHEEN_MAX = 0.1;
/** Least (ink + 0.05) / (substrate + 0.05) luminance ratio, either way round, that keeps a mark readable. */
const SCENE_MIN_CONTRAST = 1.4;

/** Per-channel white-balance cast of the visible substrate under the panel, clamped to a mild tint. */
function measureSceneCast(source: RgbaImage, panel: BrandMarkBox, allowed: Uint8Array): readonly [number, number, number] {
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = panel.y; y < panel.y + panel.height; y++) for (let x = panel.x; x < panel.x + panel.width; x++) {
    const i = y * source.width + x;
    if (allowed[i] !== 255 || source.data[i * 4 + 3] !== 255) continue;
    for (let c = 0; c < 3; c++) sum[c]! += SRGB8_TO_LINEAR[source.data[i * 4 + c]!]!;
    count++;
  }
  if (count === 0) return [1, 1, 1];
  const mean = sum.map(v => v / count);
  const white = (mean[0]! + mean[1]! + mean[2]!) / 3;
  const [lo, hi] = SCENE_CAST_RANGE;
  return [0, 1, 2].map(c => clamp((mean[c]! + 0.02) / (white + 0.02), lo, hi)) as [number, number, number];
}

/** Legibility floor: shifts the ink's luminance away from the substrate it sits on until the ratio holds. */
function keepInkLegible(ink: Float64Array, br: number, bg: number, bb: number): void {
  const il = luma(ink[0]!, ink[1]!, ink[2]!);
  const bl = luma(br, bg, bb);
  const lighter = il >= bl;
  const target = lighter
    ? SCENE_MIN_CONTRAST * (bl + 0.05) - 0.05
    : (bl + 0.05) / SCENE_MIN_CONTRAST - 0.05;
  if (lighter ? il >= target : il <= target) return;
  const shift = target - il;
  for (let c = 0; c < 3; c++) ink[c] = clamp(ink[c]! + shift);
}

/** Projected ink only. The original destination alpha remains authoritative. */
export function paintBrandMark(
  source: RgbaImage, asset: RgbaImage, placement: BrandMarkPlacement,
  options: {
    readonly allowed?: Uint8Array;
    readonly opacity?: number;
    readonly finish?: 'stamp' | 'printed';
    readonly inkLayer?: boolean;
    readonly softness?: number;
    readonly surface?: {
      readonly finish: SurfaceFinish;
      readonly panel: BrandMarkBox;
      readonly panelCorners?: QuadCorners;
      readonly ring?: Uint8Array;
      readonly gamma?: number;
      readonly shadeRange?: readonly [number, number];
      readonly grainScale?: number;
      /**
       * Curved-surface finish: tints the ink with the scene's white-balance cast, adds the substrate's
       * specular lift, and keeps the ink legible against it. Off by default so flat output is unchanged.
       */
      readonly sceneLight?: boolean;
    };
  } = {},
): RgbaImage | null {
  const box = placement.kind === 'canvas-anchor' ? brandMarkAnchorBox(source, asset, placement) : null;
  const cylinder = placement.kind === 'surface-cylinder' ? placement : null;
  const corners = placement.kind === 'surface-quad' ? placement.corners
    : cylinder ? ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([u, v]) => cylinderWrapPoint(cylinder.cylinder, cylinder.wrap, u, v)) as unknown as QuadCorners
      : box && brandMarkBoxCorners(box);
  if (!corners || options.allowed && options.allowed.length !== source.width * source.height) return null;
  let toUv: SurfaceMap;
  let bounds: { x0: number; y0: number; x1: number; y1: number };
  if (cylinder) {
    if (!(cylinder.wrap.theta1 > cylinder.wrap.theta0 && cylinder.wrap.h1 > cylinder.wrap.h0 && cylinder.cylinder.radius > 0)) return null;
    toUv = (px, py, out) => cylinderWrapUv(cylinder.cylinder, cylinder.wrap, px, py, out);
    bounds = cylinderWrapBounds(cylinder.cylinder, cylinder.wrap);
  } else {
    const forward = homographyFromUnitSquare(corners);
    const inverse = forward && invertHomography(forward);
    if (!inverse) return null;
    toUv = homographyMap(inverse);
    bounds = {
      x0: Math.min(...corners.map(p => p.x)), y0: Math.min(...corners.map(p => p.y)),
      x1: Math.max(...corners.map(p => p.x)), y1: Math.max(...corners.map(p => p.y)),
    };
  }
  const x0 = Math.max(0, Math.floor(bounds.x0));
  const y0 = Math.max(0, Math.floor(bounds.y0));
  const x1 = Math.min(source.width, Math.ceil(bounds.x1));
  const y1 = Math.min(source.height, Math.ceil(bounds.y1));
  if (x0 >= x1 || y0 >= y1) return null;

  const printed = options.finish === 'printed';
  const panel = options.surface?.panel;
  if (panel && (!options.allowed || panel.x < 0 || panel.y < 0 || panel.x + panel.width > source.width
    || panel.y + panel.height > source.height || x0 < panel.x || y0 < panel.y
    || x1 > panel.x + panel.width || y1 > panel.y + panel.height)) return null;
  const surface = panel && options.allowed
    ? measureSurfaceLight(source, panel, options.allowed, options.surface?.panelCorners, { map: toUv, asset })
    : null;
  const ringGrain = surface && panel && options.allowed && options.surface?.ring
    ? measureRingGrain(source, options.surface.ring, options.allowed, panel)
    : null;
  const inkGamma = options.surface?.gamma ?? (options.surface?.finish === 'decal' ? 0.8 : 1);
  const shadeRange = options.surface?.shadeRange;
  const grainScale = options.surface?.grainScale ?? 1;
  const mean = new Float64Array(3);
  const local = new Float64Array(3);
  const sum = new Float64Array(4);
  const sample = new Float64Array(4);
  const radius = Math.max(1, Math.round(Math.min(x1 - x0, y1 - y0) / 8));
  surfaceMean(source, (x0 + x1) >> 1, (y0 + y1) >> 1, radius * 2, mean);
  const referenceLuma = luma(mean[0]!, mean[1]!, mean[2]!);
  const polarity = options.finish ? markPolarity(asset, referenceLuma) : null;
  const whitePoint = (mean[0]! + mean[1]! + mean[2]!) / 3;
  const cast = Array.from(mean, channel => clamp((channel + 0.08) / (whitePoint + 0.08), 0.75, 1.25));
  const scene = surface && panel && options.surface?.sceneLight ? measureSceneCast(source, panel, options.allowed!) : null;
  const sceneInk = new Float64Array(3);
  const opacity = clamp(options.opacity ?? 1);
  const [cTl, cTr, cBr, cBl] = corners;
  const edgeSpan = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  // Upscaled surface artwork uses strictly positive bilinear sampling to avoid
  // cubic alpha ringing and 1-pixel halo expansion; downscaled artwork keeps 4x supersampling.
  // A cylinder wrap's narrowest image span is its chord, which the corner-to-corner edges measure too.
  const upscaleBilinear = Boolean(surface)
    && asset.width <= Math.min(edgeSpan(cTl, cTr), edgeSpan(cBl, cBr))
    && asset.height <= Math.min(edgeSpan(cTl, cBl), edgeSpan(cTr, cBr));
  const data = options.inkLayer ? new Uint8Array(source.data.length) : new Uint8Array(source.data);
  const uv = new Float64Array(2);
  let applied = false;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * source.width + x;
    const offset = i * 4;
    const allowed = options.allowed ? options.allowed[i]! / 255 : 1;
    if (!surface && (!allowed || !source.data[offset + 3])) continue;
    const px = x + 0.5, py = y + 0.5;
    const front = toUv(px, py, uv);
    const u = uv[0]!, v = uv[1]!;
    if (!front || u < 0 || u > 1 || v < 0 || v > 1) continue;

    sum.fill(0);
    let coverageSamples = 4;
    if (upscaleBilinear) {
      sampleMarkBilinear(asset, u * asset.width - 0.5, v * asset.height - 0.5, sum);
      coverageSamples = 1;
    } else {
      const d = options.softness ?? 0.25;
      for (let sy = -1; sy <= 1; sy += 2) for (let sx = -1; sx <= 1; sx += 2) {
        const sampleFront = toUv(px + d * sx, py + d * sy, uv);
        const su = uv[0]!, sv = uv[1]!;
        if (!sampleFront || su < 0 || su > 1 || sv < 0 || sv > 1) continue;
        sampleMark(asset, su * asset.width - 0.5, sv * asset.height - 0.5, sum, sample);
      }
    }
    if (surface && sum[3]! > 0 && (allowed !== 1 || source.data[offset + 3] !== 255)) return null;
    const alpha = sum[3]! / coverageSamples * allowed * opacity;
    if (alpha < 0.5 / 255) continue;

    let shade = 1, grain = 0;
    if (surface && panel) {
      const index = (y - panel.y) * panel.width + x - panel.x;
      if (surface.reference >= 0.01) {
        shade = (surface.smooth[index]! / surface.reference) ** inkGamma;
        if (shadeRange) shade = clamp(shade, shadeRange[0], shadeRange[1]);
      }
      grain = (ringGrain ? ringGrain[index]! : surface.grain[index]! * inkGamma) * grainScale;
    } else if (printed) {
      surfaceMean(source, x, y, radius, local);
      const smooth = luma(local[0]!, local[1]!, local[2]!);
      const observed = luma(SRGB8_TO_LINEAR[source.data[offset]!]!, SRGB8_TO_LINEAR[source.data[offset + 1]!]!, SRGB8_TO_LINEAR[source.data[offset + 2]!]!);
      shade = clamp((smooth + 0.04) / (referenceLuma + 0.04), 0.55, 1.35);
      if (polarity !== null && polarity > 0.5) shade = Math.max(shade, Math.min(1, (3 * (smooth + 0.05) - 0.05) / polarity));
      grain = clamp((observed - smooth) * 0.35, -0.025, 0.025);
    }
    if (scene && surface && panel) {
      const index = (y - panel.y) * panel.width + x - panel.x;
      const sheen = surface.reference >= 0.01
        ? Math.min(SCENE_SHEEN_MAX, SCENE_SHEEN_GAIN * Math.max(0, surface.smooth[index]! - surface.reference))
        : 0;
      for (let c = 0; c < 3; c++) {
        sceneInk[c] = clamp((polarity ?? sum[c]! / sum[3]!) * shade * scene[c]! + grain + sheen);
      }
      keepInkLegible(sceneInk, SRGB8_TO_LINEAR[source.data[offset]!]!, SRGB8_TO_LINEAR[source.data[offset + 1]!]!, SRGB8_TO_LINEAR[source.data[offset + 2]!]!);
    }
    for (let c = 0; c < 3; c++) {
      const ink = polarity ?? sum[c]! / sum[3]!;
      const background = SRGB8_TO_LINEAR[source.data[offset + c]!]!;
      if (surface && scene) {
        const linear = options.inkLayer ? sceneInk[c]! : background * (1 - alpha) + sceneInk[c]! * alpha;
        data[offset + c] = encodeLinear(linear);
      } else if (surface) {
        // Blend linear radiance before sensor encoding so bright highlights on
        // anti-aliased edges are not clipped prematurely before coverage weighting.
        const linear = options.inkLayer ? ink * shade + grain : background * (1 - alpha) + (ink * shade + grain) * alpha;
        data[offset + c] = encodeLinear(linear);
      } else {
        const adjusted = printed ? clamp(ink * shade * cast[c]! + grain) : ink;
        data[offset + c] = encodeLinear(options.inkLayer ? adjusted : adjusted * alpha + background * (1 - alpha));
      }
    }
    if (options.inkLayer) data[offset + 3] = Math.round(alpha * 255);
    applied = true;
  }
  return applied ? { width: source.width, height: source.height, data } : null;
}

// ── 6. Clean Plate Projection and Verification ───────────────────────────────

export interface ProjectReplacementMarkOptions {
  readonly cleanPlate: RgbaImage;
  readonly asset: RgbaImage;
  readonly corners: QuadCorners;
  readonly allowed: Uint8Array;
  readonly ring?: Uint8Array;
  readonly panelBox?: BrandMarkBox;
  readonly panelCorners?: QuadCorners;
  readonly finish?: SurfaceFinish;
  readonly gamma?: number;
  readonly shadeRange?: readonly [number, number];
  readonly opacity?: number;
  /** Curved-surface placement; `corners` then only carries the wrap's image-space bounds. */
  readonly cylinder?: { readonly cylinder: CylinderSurface; readonly wrap: CylinderWrap };
}

export interface ProjectReplacementMarkResult {
  readonly image: RgbaImage;
  readonly corners: QuadCorners;
  readonly panelBox: BrandMarkBox;
  readonly usedRingGrain: boolean;
}

function maskBounds(mask: Uint8Array, width: number, height: number): BrandMarkBox | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : null;
}

/**
 * Deterministically projects an RGBA replacement asset onto an unmarked clean substrate via
 * 4-corner planar homography, linear intrinsic surface shading, and exterior ring grain.
 */
export function projectReplacementMarkOntoCleanPlate(
  options: ProjectReplacementMarkOptions,
): ProjectReplacementMarkResult | null {
  const { cleanPlate, asset, corners, allowed, ring, panelCorners, finish = 'print', gamma, shadeRange, opacity, cylinder } = options;
  if (allowed.length !== cleanPlate.width * cleanPlate.height) return null;
  if (ring && ring.length !== allowed.length) return null;
  if (!homographyFromUnitSquare(corners)) return null;
  const panelBox = options.panelBox ?? maskBounds(allowed, cleanPlate.width, cleanPlate.height);
  if (!panelBox) return null;
  const usedRingGrain = Boolean(ring && measureRingGrain(cleanPlate, ring, allowed, panelBox));
  const image = paintBrandMark(cleanPlate, asset, cylinder ? { kind: 'surface-cylinder', ...cylinder } : { kind: 'surface-quad', corners }, {
    allowed,
    opacity,
    surface: {
      finish,
      panel: panelBox,
      ...(cylinder ? { sceneLight: true } : {}),
      ...(panelCorners ? { panelCorners } : {}),
      ...(ring ? { ring } : {}),
      ...(gamma !== undefined ? { gamma } : {}),
      ...(shadeRange ? { shadeRange } : {}),
    },
  });
  if (!image) return null;
  return { image, corners, panelBox, usedRingGrain };
}

export interface PlacedArtworkGradientCorrelation {
  readonly correlation: number;
  readonly sampleCount: number;
  readonly strokePixels: number;
}

/**
 * Measures 3x3 Sobel gradient correlation across the placed artwork footprint against either
 * a caller-supplied truth raster or the exact homography projection of the replacement asset
 * onto the clean substrate, detecting model-warped letters or shifted glyph strokes.
 */
export function measurePlacedArtworkGradientCorrelation(input: {
  readonly placed: RgbaImage;
  readonly cleanPlate: RgbaImage;
  readonly asset: RgbaImage;
  readonly corners: QuadCorners;
  readonly allowed?: Uint8Array;
  readonly panelCorners?: QuadCorners;
  readonly reference?: RgbaImage;
  readonly finish?: SurfaceFinish;
  readonly gamma?: number;
  readonly shadeRange?: readonly [number, number];
  readonly cylinder?: { readonly cylinder: CylinderSurface; readonly wrap: CylinderWrap };
}): PlacedArtworkGradientCorrelation {
  const { placed, cleanPlate, asset, corners, allowed, panelCorners, finish = 'print', gamma, shadeRange, cylinder } = input;
  const placement: BrandMarkPlacement = cylinder ? { kind: 'surface-cylinder', ...cylinder } : { kind: 'surface-quad', corners };
  const { width, height } = placed;
  if (cleanPlate.width !== width || cleanPlate.height !== height) {
    return { correlation: 0, sampleCount: 0, strokePixels: 0 };
  }
  const reference = input.reference ?? paintBrandMark(
    cleanPlate,
    asset,
    placement,
    {
      allowed,
      surface: allowed
        ? {
            finish,
            panel: maskBounds(allowed, width, height) ?? { x: 0, y: 0, width, height },
            ...(panelCorners ? { panelCorners } : {}),
            ...(gamma !== undefined ? { gamma } : {}),
            ...(shadeRange ? { shadeRange } : {}),
            ...(cylinder ? { sceneLight: true } : {}),
            grainScale: 0,
          }
        : undefined,
    },
  );
  if (!reference || reference.width !== width || reference.height !== height) {
    return { correlation: 0, sampleCount: 0, strokePixels: 0 };
  }
  const inkLayer = paintBrandMark(
    cleanPlate,
    asset,
    placement,
    { allowed, inkLayer: true },
  );
  if (!inkLayer) return { correlation: 0, sampleCount: 0, strokePixels: 0 };
  const coverage = new Uint8Array(width * height);
  let strokePixels = 0;
  for (let i = 0; i < coverage.length; i++) {
    const a = inkLayer.data[i * 4 + 3]!;
    coverage[i] = a;
    if (a > 0) strokePixels++;
  }
  const lumaByte = (data: Uint8Array, i: number) =>
    0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!;
  const ga: number[] = [];
  const gb: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      // Include the 1-px stroke border so glyph/shape edges enter the gradient correlation.
      if (!coverage[i] && !coverage[i - 1] && !coverage[i + 1] && !coverage[i - width] && !coverage[i + width]) continue;
      if (allowed && !allowed[i]) continue;
      const sxA = -lumaByte(placed.data, i - width - 1) + lumaByte(placed.data, i - width + 1)
        - 2 * lumaByte(placed.data, i - 1) + 2 * lumaByte(placed.data, i + 1)
        - lumaByte(placed.data, i + width - 1) + lumaByte(placed.data, i + width + 1);
      const syA = -lumaByte(placed.data, i - width - 1) - 2 * lumaByte(placed.data, i - width) - lumaByte(placed.data, i - width + 1)
        + lumaByte(placed.data, i + width - 1) + 2 * lumaByte(placed.data, i + width) + lumaByte(placed.data, i + width + 1);
      const sxB = -lumaByte(reference.data, i - width - 1) + lumaByte(reference.data, i - width + 1)
        - 2 * lumaByte(reference.data, i - 1) + 2 * lumaByte(reference.data, i + 1)
        - lumaByte(reference.data, i + width - 1) + lumaByte(reference.data, i + width + 1);
      const syB = -lumaByte(reference.data, i - width - 1) - 2 * lumaByte(reference.data, i - width) - lumaByte(reference.data, i - width + 1)
        + lumaByte(reference.data, i + width - 1) + 2 * lumaByte(reference.data, i + width) + lumaByte(reference.data, i + width + 1);
      ga.push(sxA, syA);
      gb.push(sxB, syB);
    }
  }
  const sampleCount = ga.length / 2;
  if (sampleCount < 4) return { correlation: 0, sampleCount, strokePixels };
  let meanA = 0, meanB = 0;
  for (let i = 0; i < ga.length; i++) {
    meanA += ga[i]!;
    meanB += gb[i]!;
  }
  meanA /= ga.length;
  meanB /= gb.length;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < ga.length; i++) {
    const da = ga[i]! - meanA;
    const db = gb[i]! - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const correlation = denA > 0 && denB > 0 ? num / Math.sqrt(denA * denB) : 0;
  return { correlation, sampleCount, strokePixels };
}

// ── 7. Corner Mark Replacement ────────────────────────────────────────────────

export interface DetectedBrandMark {
  readonly grid: Size;
  readonly box: BrandMarkBox;
  readonly ink: Uint8Array;
  readonly corners: QuadCorners;
  readonly softness?: number;
}

/** Form an ink mask inside a measured detached corner, including only the fringe attached to its core. */
export function detectCornerBrandMark(
  source: RgbaImage, box: BrandMarkBox, coreBox: BrandMarkBox, background: readonly [number, number, number],
): DetectedBrandMark | null {
  const { width, height } = box;
  const ink = new Uint8Array(width * height);
  const candidates = new Uint8Array(ink.length);
  const distance = (x: number, y: number) => {
    const p = (y * source.width + x) * 4;
    return source.data[p + 3]! < 240 ? 0 : Math.max(Math.abs(source.data[p]! - background[0]),
      Math.abs(source.data[p + 1]! - background[1]), Math.abs(source.data[p + 2]! - background[2]));
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = box.x + x, sy = box.y + y;
    if (sx < coreBox.x || sx >= coreBox.x + coreBox.width || sy < coreBox.y || sy >= coreBox.y + coreBox.height) continue;
    if (distance(sx, sy) > 18) {
      candidates[y * width + x] = 255;
    }
  }
  const core = admitBrandMarkInk(box, candidates);
  const corners = brandMarkInkCorners(box, core);
  if (!corners) return null;
  let edgePixels = 0, fringePixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (core[i]) {
      ink[i] = 255;
      if (x === 0 || x + 1 === width || y === 0 || y + 1 === height
        || !core[i - 1] || !core[i + 1] || !core[i - width] || !core[i + width]) edgePixels++;
      continue;
    }
    const contrast = distance(box.x + x, box.y + y);
    if (contrast <= 5 || contrast > 18) continue;
    for (let dy = -2; dy <= 2 && !ink[y * width + x]; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy;
      if (Math.abs(dx) + Math.abs(dy) <= 2 && nx >= 0 && nx < width && ny >= 0 && ny < height && core[ny * width + nx]) {
        if (Math.abs(dx) === 2 || Math.abs(dy) === 2) {
          // A two-step axial fringe needs an intervening ink sample to cross the gap.
          const between = distance(box.x + x + dx / 2, box.y + y + dy / 2);
          if (between <= 5 || between > 18) continue;
        }
        ink[i] = 255;
        fringePixels++;
        break;
      }
    }
  }
  const softness = 0.25 + 0.17 * Math.min(1, fringePixels / Math.max(1, edgePixels));
  return { grid: { width: source.width, height: source.height }, box, ink, corners, softness };
}

function cleanEdge(source: RgbaImage, x: number, y: number, horizontal: boolean): readonly number[] | null {
  if (x < 0 || x >= source.width || y < 0 || y >= source.height) return null;
  const channels: number[][] = [[], [], []];
  for (let d = -2; d <= 2; d++) {
    const px = horizontal ? clamp(x + d, 0, source.width - 1) : x;
    const py = horizontal ? y : clamp(y + d, 0, source.height - 1);
    const p = (py * source.width + px) * 4;
    if (source.data[p + 3]! < 240) continue;
    for (let c = 0; c < 3; c++) channels[c]!.push(SRGB8_TO_LINEAR[source.data[p + c]!]!);
  }
  return channels[0]!.length ? channels.map(median) : null;
}

function linearPixelLuma(source: RgbaImage, x: number, y: number): number {
  const p = (y * source.width + x) * 4;
  return luma(SRGB8_TO_LINEAR[source.data[p]!]!, SRGB8_TO_LINEAR[source.data[p + 1]!]!, SRGB8_TO_LINEAR[source.data[p + 2]!]!);
}

function horizontalGrain(source: RgbaImage, x: number, y: number, surfaceLuma: number): number {
  if (x < 2 || x >= source.width - 2 || source.data[(y * source.width + x) * 4 + 3]! < 240) return 0;
  const center = linearPixelLuma(source, x, y);
  const smooth = (linearPixelLuma(source, x - 2, y) + linearPixelLuma(source, x - 1, y) + center
    + linearPixelLuma(source, x + 1, y) + linearPixelLuma(source, x + 2, y)) / 5;
  if (Math.abs(smooth - surfaceLuma) > 0.025 + 0.2 * surfaceLuma) return 0;
  return clamp(center - smooth, -0.07, 0.07);
}

function measuredEdgeLuma(rgb: readonly number[]): number {
  return luma(rgb[0]!, rgb[1]!, rgb[2]!);
}

function rebuildBrandMarkSurface(
  source: RgbaImage, detected: DetectedBrandMark, allowed?: Uint8Array,
): RgbaImage | null {
  const { box, grid, ink } = detected;
  if (ink.length !== box.width * box.height || allowed && allowed.length !== source.width * source.height) return null;
  const sx = source.width / grid.width, sy = source.height / grid.height;
  const x0 = Math.max(0, Math.floor(box.x * sx)), y0 = Math.max(0, Math.floor(box.y * sy));
  const x1 = Math.min(source.width, Math.ceil((box.x + box.width) * sx));
  const y1 = Math.min(source.height, Math.ceil((box.y + box.height) * sy));
  if (x1 <= x0 || y1 <= y0) return null;
  const xGrid = Array.from({ length: x1 - x0 }, (_, x) => Math.floor((x + x0 + 0.5) / sx) - box.x);
  const yGrid = Array.from({ length: y1 - y0 }, (_, y) => Math.floor((y + y0 + 0.5) / sy) - box.y);
  const top = xGrid.map((_, x) => cleanEdge(source, x + x0, y0 - 1, true));
  const bottom = xGrid.map((_, x) => cleanEdge(source, x + x0, y1, true));
  const left = yGrid.map((_, y) => cleanEdge(source, x0 - 1, y + y0, false));
  const right = yGrid.map((_, y) => cleanEdge(source, x1, y + y0, false));
  const cleaned = new Uint8Array(source.data);
  const fill = new Float64Array(3);
  let erased = false;
  for (let y = 0; y < yGrid.length; y++) {
    const gy = yGrid[y]!;
    if (gy < 0 || gy >= box.height) continue;
    for (let x = 0; x < xGrid.length; x++) {
      const gx = xGrid[x]!;
      if (gx < 0 || gx >= box.width || !ink[gy * box.width + gx]) continue;
      const index = (y + y0) * source.width + x + x0;
      if ((allowed && allowed[index] !== 255) || cleaned[index * 4 + 3]! < 240) return null;
      const t = top[x]!, b = bottom[x]!, l = left[y]!, r = right[y]!;
      let wt = t ? 1 / (y + 1) : 0, wb = b ? 1 / (yGrid.length - y) : 0;
      let wl = l ? 1 / (x + 1) : 0, wr = r ? 1 / (xGrid.length - x) : 0;
      if (t && b && l && r) {
        const alongX = Math.abs(measuredEdgeLuma(l) - measuredEdgeLuma(r));
        const alongY = Math.abs(measuredEdgeLuma(t) - measuredEdgeLuma(b));
        // Follow the pair of borders on the same lighting contour when the
        // opposite direction crosses a shadow or highlight.
        const powerX = 0.015 + alongX, powerY = 0.015 + alongY;
        wt *= powerX / powerY + 0.05;
        wb *= powerX / powerY + 0.05;
        wl *= powerY / powerX + 0.05;
        wr *= powerY / powerX + 0.05;
      }
      const weights = wt + wb + wl + wr;
      if (!weights) return null;
      for (let c = 0; c < 3; c++) {
        fill[c] = (wt * (t?.[c] ?? 0) + wb * (b?.[c] ?? 0) + wl * (l?.[c] ?? 0) + wr * (r?.[c] ?? 0)) / weights;
      }
      const surfaceLuma = luma(fill[0]!, fill[1]!, fill[2]!);
      // Reuse only the high frequencies from a clean, similarly lit strip.
      // The donor contributes no edges or change to the estimated base colour.
      const donorSeed = (Math.imul(x + x0, 0x45d9f3b) ^ Math.imul(y + y0, 0x119de1f3)) >>> 0;
      const donorDistance = 3 + donorSeed % 21;
      const leftDonor = x0 - donorDistance, rightDonor = x1 + donorDistance;
      const donor = leftDonor >= 2 && ((donorSeed & 1) !== 0 || rightDonor >= source.width - 2) ? leftDonor : rightDonor;
      const grain = horizontalGrain(source, donor, y + y0, surfaceLuma);
      for (let c = 0; c < 3; c++) cleaned[index * 4 + c] = encodeLinear(fill[c]! + grain);
      erased = true;
    }
  }
  return erased ? { ...source, data: cleaned } : null;
}

/** Reuse the measured grid on Keep so the print is rendered from the asset at native size. */
export function replaceDetectedBrandMark(
  source: RgbaImage, asset: RgbaImage, detected: DetectedBrandMark, allowed?: Uint8Array,
  surfaceAlreadyClean = false,
): RgbaImage | null {
  const placement = fitBrandMarkToSlot(asset, detected.corners);
  if (placement.kind !== 'fit') return null;
  const cleaned = surfaceAlreadyClean ? source : rebuildBrandMarkSurface(source, detected, allowed);
  if (!cleaned) return null;
  const sx = source.width / detected.grid.width, sy = source.height / detected.grid.height;
  const scale = (p: Point) => ({ x: p.x * sx, y: p.y * sy });
  const [tl, tr, br, bl] = placement.corners;
  const corners: QuadCorners = [scale(tl), scale(tr), scale(br), scale(bl)];
  return paintBrandMark(cleaned, asset, { kind: 'surface-quad', corners }, { allowed, finish: 'printed', softness: detected.softness });
}

export function brandMarkInkLayer(
  source: RgbaImage, asset: RgbaImage, detected: DetectedBrandMark, target: Size,
): RgbaImage | null {
  const placement = fitBrandMarkToSlot(asset, detected.corners);
  if (placement.kind !== 'fit') return null;
  const cleaned = rebuildBrandMarkSurface(source, detected);
  if (!cleaned) return null;
  const { x, y, width, height } = detected.box;
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * source.width + x) * 4;
    data.set(cleaned.data.subarray(start, start + width * 4), row * width * 4);
  }
  const translate = (p: Point) => ({ x: p.x - x, y: p.y - y });
  const [tl, tr, br, bl] = placement.corners;
  const corners: QuadCorners = [translate(tl), translate(tr), translate(br), translate(bl)];
  const layer = paintBrandMark({ width, height, data }, asset, { kind: 'surface-quad', corners }, { finish: 'printed', inkLayer: true, softness: detected.softness });
  return layer && resampleRgbaCatmullRom(layer, target.width, target.height);
}

export function brandMarkStampLayer(
  asset: RgbaImage, target: Size, background: readonly [number, number, number],
): RgbaImage {
  const layer = resampleRgbaCatmullRom(asset, target.width, target.height);
  const [r, g, b] = background;
  const polarity = markPolarity(layer, luma(SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!));
  if (polarity === null) return layer;
  const ink = encodeLinear(polarity);
  const data = new Uint8Array(layer.data);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]) data.fill(ink, i, i + 3);
  }
  return { ...layer, data };
}
