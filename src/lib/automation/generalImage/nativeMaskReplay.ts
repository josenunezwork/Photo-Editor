import type { RgbaImage } from '@/lib/marketplace/types';
import { encodedLuma } from './photoPhysicsProfile';

/** A caller can smooth coverage while keeping the nearest-cell footprint as the write boundary. */
export function resampleRetainedMask(
  mask: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number,
  mode: 'nearest' | 'inward-bilinear' = 'nearest',
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return mask;
  const out = new Uint8Array(dstW * dstH);
  const xMap = new Int32Array(dstW);
  const xLeft = new Int32Array(dstW);
  const xWeight = new Float64Array(dstW);
  const smooth = mode === 'inward-bilinear' && dstW >= srcW && dstH >= srcH;
  for (let x = 0; x < dstW; x++) {
    const edge = (x + 0.5) * srcW / dstW;
    xMap[x] = Math.floor(edge);
    const center = Math.max(0, Math.min(srcW - 1, edge - 0.5));
    xLeft[x] = Math.floor(center);
    xWeight[x] = center - xLeft[x]!;
  }
  for (let y = 0; y < dstH; y++) {
    const edge = (y + 0.5) * srcH / dstH;
    const nearestRow = Math.floor(edge) * srcW;
    const center = Math.max(0, Math.min(srcH - 1, edge - 0.5));
    const top = Math.floor(center);
    const row0 = top * srcW;
    const row1 = Math.min(srcH - 1, top + 1) * srcW;
    const fy = center - top;
    for (let x = 0; x < dstW; x++) {
      const index = y * dstW + x;
      const prior = mask[nearestRow + xMap[x]!]!;
      if (!prior) continue;
      if (!smooth) {
        out[index] = prior;
        continue;
      }
      const x0 = xLeft[x]!;
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = xWeight[x]!;
      const a = mask[row0 + x0]! * (1 - fx) + mask[row0 + x1]! * fx;
      const b = mask[row1 + x0]! * (1 - fx) + mask[row1 + x1]! * fx;
      out[index] = Math.min(prior, Math.round(a * (1 - fy) + b * fy));
    }
  }
  return out;
}

function projectAdjustmentMask(mask: Uint8Array, srcW: number, srcH: number, width: number, height: number) {
  const nearest = new Uint8Array(width * height);
  const bilinear = new Uint8Array(nearest.length);
  const columns = new Int32Array(width);
  const left = new Int32Array(width);
  const weights = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const edge = (x + 0.5) * srcW / width;
    const center = Math.max(0, Math.min(srcW - 1, edge - 0.5));
    columns[x] = Math.floor(edge);
    left[x] = Math.floor(center);
    weights[x] = center - left[x]!;
  }
  for (let y = 0; y < height; y++) {
    const edge = (y + 0.5) * srcH / height;
    const row = Math.floor(edge) * srcW;
    const center = Math.max(0, Math.min(srcH - 1, edge - 0.5));
    const top = Math.floor(center);
    const row0 = top * srcW, row1 = Math.min(srcH - 1, top + 1) * srcW;
    const fy = center - top;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const x0 = left[x]!, x1 = Math.min(srcW - 1, x0 + 1), fx = weights[x]!;
      const a = mask[row0 + x0]! * (1 - fx) + mask[row0 + x1]! * fx;
      const b = mask[row1 + x0]! * (1 - fx) + mask[row1 + x1]! * fx;
      nearest[i] = mask[row + columns[x]!]!;
      bilinear[i] = Math.round(a * (1 - fy) + b * fy);
    }
  }
  return { nearest, bilinear };
}

function distanceFromMaskEdge(nearest: Uint8Array, bilinear: Uint8Array, width: number, height: number, radius: number) {
  const distance = radius < 255 ? new Uint8Array(nearest.length) : new Uint32Array(nearest.length);
  distance.fill(radius + 1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, value = nearest[i]!, alpha = bilinear[i]!;
    if (alpha > 0 && alpha < 255) distance[i] = 0;
    if (x > 0 && value !== nearest[i - 1]) distance[i] = distance[i - 1] = 0;
    if (y > 0 && value !== nearest[i - width]) distance[i] = distance[i - width] = 0;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x > 0 && distance[i - 1]! + 1 < distance[i]!) distance[i] = distance[i - 1]! + 1;
    if (y > 0 && distance[i - width]! + 1 < distance[i]!) distance[i] = distance[i - width]! + 1;
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x + 1 < width && distance[i + 1]! + 1 < distance[i]!) distance[i] = distance[i + 1]! + 1;
    if (y + 1 < height && distance[i + width]! + 1 < distance[i]!) distance[i] = distance[i + width]! + 1;
  }
  return distance;
}

function hasNearbyCoverage(nearest: Uint8Array, width: number, height: number, x: number, y: number, radius: number): boolean {
  for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
    const span = radius - Math.abs(row - y);
    for (let col = Math.max(0, x - span); col <= Math.min(width - 1, x + span); col++) {
      if (nearest[row * width + col]) return true;
    }
  }
  return false;
}

export function canSnapRetainedMask(srcW: number, srcH: number, dstW: number, dstH: number): boolean {
  return dstW >= srcW && dstH >= srcH && Math.max(dstW / srcW, dstH / srcH) > 1.25;
}

/** Projects a retained adjustment onto a photo, using nearby solid coverage to resolve its native edge. */
export function snapRetainedMaskToNative(mask: Uint8Array, srcW: number, srcH: number, source: RgbaImage): Uint8Array {
  const { width, height, data } = source;
  if (!canSnapRetainedMask(srcW, srcH, width, height) || mask.every(value => value === mask[0])) {
    return resampleRetainedMask(mask, srcW, srcH, width, height, 'inward-bilinear');
  }

  const growth = Math.ceil(Math.max(width / srcW, height / srcH));
  const radius = growth + 2;
  const { nearest, bilinear } = projectAdjustmentMask(mask, srcW, srcH, width, height);
  const distance = distanceFromMaskEdge(nearest, bilinear, width, height, radius);
  const classes = new Uint8Array(nearest.length);
  const background = 1, foreground = 2;
  // Sample past the transition where solid alpha is less likely to describe the disputed edge.
  const stride = Math.ceil((radius + 2 * growth) / 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (distance[i]! > radius || data[i * 4 + 3] !== 255) continue;
    let fg = 0, bg = 0, fgSquares = 0, bgSquares = 0, fgCount = 0, bgCount = 0;
    for (let dy = -4 * stride; dy <= 4 * stride; dy += stride) {
      const row = y + dy;
      if (row < 0 || row >= height) continue;
      for (let dx = -4 * stride; dx <= 4 * stride; dx += stride) {
        const col = x + dx;
        if (col < 0 || col >= width) continue;
        const sample = row * width + col;
        if (distance[sample]! <= growth || data[sample * 4 + 3] !== 255) continue;
        if (bilinear[sample] === 255) {
          const luma = encodedLuma(data, sample * 4);
          fg += luma;
          fgSquares += luma * luma;
          fgCount++;
        } else if (bilinear[sample] === 0) {
          const luma = encodedLuma(data, sample * 4);
          bg += luma;
          bgSquares += luma * luma;
          bgCount++;
        }
      }
    }
    if (fgCount < 2 || bgCount < 2) continue;
    fg /= fgCount;
    bg /= bgCount;
    const variance = fgSquares / fgCount - fg * fg + bgSquares / bgCount - bg * bg;
    // Overlapping reference colours are weak evidence for moving a mask across a textured or shaded surface.
    if ((fg - bg) ** 2 < Math.max(64, 4 * variance)) continue;
    const luma = encodedLuma(data, i * 4);
    classes[i] = Math.abs(luma - fg) < Math.abs(luma - bg) ? foreground : background;
  }

  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const kind = classes[i]!;
    if (!kind) {
      bilinear[i] = Math.min(bilinear[i]!, nearest[i]!);
      continue;
    }
    if (!nearest[i] && (kind !== foreground || !hasNearbyCoverage(nearest, width, height, x, y, growth))) {
      bilinear[i] = 0;
      continue;
    }
    // Only the first pixel on each side of the classified edge gets intermediate coverage.
    const votes = 4 * Number(kind === foreground)
      + Number(((x > 0 ? classes[i - 1] : 0) || kind) === foreground)
      + Number(((x + 1 < width ? classes[i + 1] : 0) || kind) === foreground)
      + Number(((y > 0 ? classes[i - width] : 0) || kind) === foreground)
      + Number(((y + 1 < height ? classes[i + width] : 0) || kind) === foreground);
    bilinear[i] = Math.round(votes * 255 / 8);
  }
  return bilinear;
}
