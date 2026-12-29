import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset, GeneralImagePixels } from './types';

/** Tint RGB for directly detected region pixels (blue). */
export const REGION_OVERLAY_DETECTED_RGB = /*#__PURE__*/ Object.freeze([59, 130, 246] as const);

/** Counts 8-connected editable areas in an RGBA mask asset (alpha >= 128 or red >= 128). */
export function countMaskAssetAreas(mask: GeneralImageAsset): number {
  const bytes = decodeGeneralImagePixels(mask);
  if (bytes === null) return 0;
  const { width, height } = mask;
  const total = width * height;
  if (total === 0 || bytes.length !== total * 4) return 0;
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  let components = 0;
  for (let start = 0; start < total; start += 1) {
    if (visited[start]) continue;
    const off = start * 4;
    if (bytes[off + 3]! < 128 && bytes[off]! < 128) continue;
    components += 1;
    visited[start] = 1;
    let top = 0;
    stack[top++] = start;
    while (top > 0) {
      const idx = stack[--top]!;
      const x = idx % width;
      const y = (idx - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const row = ny * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const next = row + nx;
          if (visited[next]) continue;
          const nextOff = next * 4;
          if (bytes[nextOff + 3]! < 128 && bytes[nextOff]! < 128) continue;
          visited[next] = 1;
          stack[top++] = next;
        }
      }
    }
  }
  return components;
}

/** Renders a source-bound overlay preview for a user-marked RGBA mask asset (where red channel >= 128 marks the editable area). */
export function renderMaskOverlayPixels(
  source: GeneralImageAsset,
  mask: GeneralImageAsset,
): GeneralImagePixels | null {
  if (source.width !== mask.width || source.height !== mask.height) return null;
  const sourceBytes = decodeGeneralImagePixels(source);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (sourceBytes === null || maskBytes === null) return null;
  const output = new Uint8Array(sourceBytes);
  const total = source.width * source.height;
  for (let i = 0; i < total; i += 1) {
    const offset = i * 4;
    const m = maskBytes[offset]!;
    if (m === 0) continue;
    const strength = m / 510;
    output[offset] = Math.round(output[offset]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[0] * strength);
    output[offset + 1] = Math.round(output[offset + 1]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[1] * strength);
    output[offset + 2] = Math.round(output[offset + 2]! * (1 - strength) + REGION_OVERLAY_DETECTED_RGB[2] * strength);
  }
  return encodeGeneralImagePixels(source.width, source.height, output);
}
