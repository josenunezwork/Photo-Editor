/**
 * Compacts a document-sized `askObjectSelector` mask (`Float32Array`, up to 96 MB on 24 MP) into a small local mask
 * and SVG boundary contours inside the worker so the main UI thread never scans millions of floats.
 */

import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { HidePrivateContours, HidePrivateMask, HidePrivateRect } from './hidePrivateTypes';
import { extractMaskContours } from './redactPixels';

export function compactPromptMask(
  fullMask: Float32Array,
  docWidth: number,
  docHeight: number,
  docX: number,
  docY: number,
): { readonly rect: HidePrivateRect; readonly mask: HidePrivateMask; readonly contours: HidePrivateContours } | null {
  if (fullMask.length !== docWidth * docHeight || docWidth < 1 || docHeight < 1) return null;
  let top = false, bottom = false, left = false, right = false;
  for (let x = 0; x < docWidth; x += 1) {
    top ||= fullMask[x]! >= 0.5;
    bottom ||= fullMask[(docHeight - 1) * docWidth + x]! >= 0.5;
  }
  for (let y = 0; y < docHeight; y += 1) {
    left ||= fullMask[y * docWidth]! >= 0.5;
    right ||= fullMask[y * docWidth + docWidth - 1]! >= 0.5;
  }
  if (Number(top) + Number(bottom) + Number(left) + Number(right) >= 3) return null;
  const scale = Math.min(1, 512 / Math.max(docWidth, docHeight));
  const sw = Math.max(2, Math.round(docWidth * scale));
  const sh = Math.max(2, Math.round(docHeight * scale));
  const solid = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    const sy = Math.min(docHeight - 1, Math.floor(((y + 0.5) * docHeight) / sh));
    const sRow = sy * docWidth;
    const dRow = y * sw;
    for (let x = 0; x < sw; x += 1) {
      const sx = Math.min(docWidth - 1, Math.floor(((x + 0.5) * docWidth) / sw));
      if (fullMask[sRow + sx]! >= 0.45) solid[dRow + x] = 1;
    }
  }
  const cx = Math.max(0, Math.min(sw - 1, Math.floor((docX / Math.max(1, docWidth)) * sw)));
  const cy = Math.max(0, Math.min(sh - 1, Math.floor((docY / Math.max(1, docHeight)) * sh)));
  const { components, labels } = labelComponents(solid, sw, sh);
  let targetId = labels[cy * sw + cx]!;
  if (!targetId) {
    outer: for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && nx < sw && ny >= 0 && ny < sh && labels[ny * sw + nx]!) {
          targetId = labels[ny * sw + nx]!;
          break outer;
        }
      }
    }
  }
  if (!targetId) return null;
  const comp = components.find((item) => item.id === targetId);
  if (!comp || comp.pixels < 4 || comp.pixels > sw * sh * 0.65) return null;
  const { x: bx, y: by, width: bw, height: bh } = comp.box;
  const alpha = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y += 1) {
    for (let x = 0; x < bw; x += 1) {
      if (labels[(by + y) * sw + (bx + x)] === targetId) alpha[y * bw + x] = 255;
    }
  }
  const rect: HidePrivateRect = {
    x: (bx / sw) * docWidth,
    y: (by / sh) * docHeight,
    w: Math.max(4, (bw / sw) * docWidth),
    h: Math.max(4, (bh / sh) * docHeight),
  };
  return { rect, mask: { width: bw, height: bh, alpha }, contours: extractMaskContours(alpha, bw, bh, rect) };
}
