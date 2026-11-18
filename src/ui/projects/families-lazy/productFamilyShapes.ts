/**
 * Colour-invariant product silhouette extraction and within-family framing comparison.
 *
 * Calls the shared plain-background cutout and morphology leaves without altering
 * any pinned method implementation module. Detached bottom-corner brand marks are
 * trimmed before measuring the main silhouette so corner logos neither fuse
 * unrelated items nor skew product framing bounds; photos without a clean studio
 * silhouette fail closed to `null` rather than guessing from busy room scenes.
 * See `productFamilies.ts` for how shape evidence combines with name stems.
 */

import { erode, labelComponents } from '@/lib/marketplace/morphology';
import { chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { PRODUCT_FAMILY_COPY as COPY } from './productFamilyCopy';

export const FAMILY_SHAPE_GRID_EDGE = 16;

export interface ProductFramingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ProductShapeSignature {
  readonly box: ProductFramingBox;
  readonly pixelAspect: number;
  readonly fill: number;
  readonly centreX: number;
  readonly centreY: number;
  readonly baselineY: number;
  readonly grid: Float32Array;
  readonly solidness: number;
  readonly bottomBandFill: number;
  readonly plainStudio: boolean;
}

export type ScannedProductShape = ProductShapeSignature | null | 'decode-failed';

export interface FamilyFramingFinding {
  readonly kind: 'same-product-framed-differently';
  readonly summary: string;
}

export function extractProductShape(frame: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}): ProductShapeSignature | null {
  const { width, height, data } = frame;
  if (width < 8 || height < 8 || data.length !== width * height * 4) return null;

  const rgba = data instanceof Uint8Array
    ? data
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

  let hasAlpha = false;
  for (let index = 3; index < rgba.length; index += 4) {
    if (rgba[index]! < 250) {
      hasAlpha = true;
      break;
    }
  }

  let rawAlpha: Uint8Array | null = null;
  let plainStudio = hasAlpha;
  if (hasAlpha) {
    rawAlpha = Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 3]!);
  } else {
    const plain = chooseMarketplaceCutout({ width, height, data: rgba }, null);
    if (plain) {
      rawAlpha = plain.alpha;
      plainStudio = true;
    }
  }
  if (!rawAlpha) return null;

  const binary = Uint8Array.from(rawAlpha, value => (value >= 128 ? 1 : 0));

  // Corner brand marks sit below empty studio sweep in the outer columns; clearing only
  // columns whose middle 70% height is empty preserves wide products that fill those columns.
  const yMid0 = Math.floor(height * 0.14);
  const yMid1 = Math.floor(height * 0.84);
  const yBot0 = Math.floor(height * 0.85);
  const maxMidSpecks = Math.max(1, Math.floor((yMid1 - yMid0) * 0.02));
  for (let x = Math.floor(width * 0.65); x < width; x += 1) {
    let midForeground = 0;
    for (let y = yMid0; y < yMid1; y += 1) midForeground += binary[y * width + x]!;
    if (midForeground <= maxMidSpecks) {
      for (let y = yBot0; y < height; y += 1) binary[y * width + x] = 0;
    }
  }
  for (let x = 0; x < Math.ceil(width * 0.35); x += 1) {
    let midForeground = 0;
    for (let y = yMid0; y < yMid1; y += 1) midForeground += binary[y * width + x]!;
    if (midForeground <= maxMidSpecks) {
      for (let y = yBot0; y < height; y += 1) binary[y * width + x] = 0;
    }
  }

  const eroded = erode(binary, width, height, 1);
  const usedErosion = eroded.some(value => value > 0);
  const componentMask = usedErosion ? eroded : binary;
  const { components, labels } = labelComponents(componentMask, width, height, 8);
  const minPixels = Math.max(4, width * height * 0.002);
  const significant = components.filter(part => part.pixels >= minPixels);
  if (significant.length === 0) return null;

  const largest = significant.reduce((best, part) => (part.pixels > best.pixels ? part : best));
  const multiPartSet = significant.filter(part => part.pixels >= largest.pixels * 0.12).length >= 3;
  const keepIds = new Set<number>(
    multiPartSet
      ? significant.filter(part => part.pixels >= largest.pixels * 0.08).map(part => part.id)
      : [largest.id],
  );

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let area = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!keepIds.has(labels[y * width + x]!)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      area += 1;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  if (usedErosion) {
    minX = Math.max(0, minX - 1);
    minY = Math.max(0, minY - 1);
    maxX = Math.min(width - 1, maxX + 1);
    maxY = Math.min(height - 1, maxY + 1);
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  if (boxW * boxH < width * height * 0.008) return null;
  if (!hasAlpha && boxW >= width * 0.98 && boxH >= height * 0.98 && area / (boxW * boxH) > 0.94) {
    return null;
  }

  const cells = FAMILY_SHAPE_GRID_EDGE * FAMILY_SHAPE_GRID_EDGE;
  const grid = new Float32Array(cells);
  const counts = new Uint32Array(cells);
  let foregroundInBox = 0;
  for (let y = minY; y <= maxY; y += 1) {
    const gy = Math.min(FAMILY_SHAPE_GRID_EDGE - 1, Math.floor(((y - minY) * FAMILY_SHAPE_GRID_EDGE) / boxH));
    for (let x = minX; x <= maxX; x += 1) {
      const gx = Math.min(FAMILY_SHAPE_GRID_EDGE - 1, Math.floor(((x - minX) * FAMILY_SHAPE_GRID_EDGE) / boxW));
      const on = binary[y * width + x]!;
      const cell = gy * FAMILY_SHAPE_GRID_EDGE + gx;
      grid[cell] += on;
      counts[cell] += 1;
      foregroundInBox += on;
    }
  }
  for (let cell = 0; cell < cells; cell += 1) {
    grid[cell] = counts[cell] ? grid[cell]! / counts[cell]! : 0;
  }

  let bottomBandFill = 0;
  const lastRow = (FAMILY_SHAPE_GRID_EDGE - 1) * FAMILY_SHAPE_GRID_EDGE;
  for (let gx = 0; gx < FAMILY_SHAPE_GRID_EDGE; gx += 1) {
    bottomBandFill += grid[lastRow + gx]!;
  }
  bottomBandFill /= FAMILY_SHAPE_GRID_EDGE;

  const box: ProductFramingBox = {
    x: minX / width,
    y: minY / height,
    width: boxW / width,
    height: boxH / height,
  };
  return {
    box,
    pixelAspect: boxW / boxH,
    fill: Math.max(box.width, box.height),
    centreX: box.x + box.width / 2,
    centreY: box.y + box.height / 2,
    baselineY: box.y + box.height,
    grid,
    solidness: foregroundInBox / (boxW * boxH),
    bottomBandFill,
    plainStudio,
  };
}

export function shapeOverlap(left: ProductShapeSignature, right: ProductShapeSignature): number {
  let intersection = 0;
  let union = 0;
  for (let index = 0; index < left.grid.length; index += 1) {
    intersection += Math.min(left.grid[index]!, right.grid[index]!);
    union += Math.max(left.grid[index]!, right.grid[index]!);
  }
  return union > 0 ? intersection / union : 0;
}

export function sameProductShape(
  left: ProductShapeSignature,
  right: ProductShapeSignature,
  minimumOverlap = 0.93,
): boolean {
  if (!left.plainStudio || !right.plainStudio) return false;
  const aspectRatio = Math.max(left.pixelAspect / right.pixelAspect, right.pixelAspect / left.pixelAspect);
  if (aspectRatio > 1.06) return false;
  if (Math.abs(left.bottomBandFill - right.bottomBandFill) > 0.14) return false;
  if (Math.abs(left.solidness - right.solidness) > 0.08) return false;
  return shapeOverlap(left, right) >= minimumOverlap;
}

export function assessFamilyFraming(
  members: readonly { readonly width: number; readonly height: number; readonly shape: ProductShapeSignature | null }[],
): FamilyFramingFinding | null {
  if (members.length < 2) return null;
  const frameRatios = members.map(member => member.width / Math.max(1, member.height));
  const frameRatioSpread = Math.max(...frameRatios) / Math.max(1e-6, Math.min(...frameRatios));

  const measured = members.filter((member): member is { width: number; height: number; shape: ProductShapeSignature } => member.shape !== null);
  if (measured.length < 2) {
    return frameRatioSpread > 1.05
      ? { kind: 'same-product-framed-differently', summary: COPY.framingProportions }
      : null;
  }

  const fills = measured.map(member => member.shape.fill);
  const widths = measured.map(member => member.shape.box.width);
  const heights = measured.map(member => member.shape.box.height);
  const aspects = measured.map(member => member.shape.pixelAspect);
  const sameAspectFamily = Math.max(...aspects) / Math.max(1e-6, Math.min(...aspects)) <= 1.15;

  const sizeDiffers = Math.max(...fills) - Math.min(...fills) > 0.06
    || (sameAspectFamily && (
      Math.max(...widths) - Math.min(...widths) > 0.065
      || Math.max(...heights) - Math.min(...heights) > 0.065
    ));

  const centreXs = measured.map(member => member.shape.centreX);
  const centreYs = measured.map(member => member.shape.centreY);
  const baselines = measured.map(member => member.shape.baselineY);
  const positionDiffers = Math.max(...centreXs) - Math.min(...centreXs) > 0.05
    || Math.max(...centreYs) - Math.min(...centreYs) > 0.05
    || Math.max(...baselines) - Math.min(...baselines) > 0.05;

  if (frameRatioSpread > 1.05 && !(sizeDiffers || positionDiffers)) {
    return { kind: 'same-product-framed-differently', summary: COPY.framingProportions };
  }
  if (sizeDiffers && positionDiffers) {
    return { kind: 'same-product-framed-differently', summary: COPY.framingSizeAndPosition };
  }
  if (sizeDiffers || frameRatioSpread > 1.05) {
    return { kind: 'same-product-framed-differently', summary: COPY.framingSize };
  }
  if (positionDiffers) {
    return { kind: 'same-product-framed-differently', summary: COPY.framingPosition };
  }
  return null;
}
