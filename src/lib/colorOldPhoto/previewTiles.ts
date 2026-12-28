import type { HandNatural } from '@/lib/hand/contract';
import { renderNaturalTintPatch } from '@/lib/hand/naturalTint';
import { layPatch } from '@/lib/hand/patch';
import type { HandCover } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';

import { hexToLinearRgb, materialEntry } from './materialSwatches';

export interface SwatchPreviewTile {
  readonly name: string;
  readonly hex: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * Renders six small pictures of the exact touched place — one for each fitting color of `material` — using the
 * same natural colorization engine that colors the full photo. Runs in ~15 ms so material switches feel instant.
 */
export function renderThingPreviews(
  photo: HandPhoto,
  cover: HandCover,
  material: HandNatural,
  tileW = 148,
  tileH = 110,
): readonly SwatchPreviewTile[] {
  const { rect, data } = cover;
  // Find the tight core of the touched thing (alpha >= 0.45) so soft edge padding does not zoom out a face.
  let minX = rect.w, minY = rect.h, maxX = -1, maxY = -1;
  for (let y = 0; y < rect.h; y += 2) for (let x = 0; x < rect.w; x += 2) {
    if (data[y * rect.w + x]! >= 0.45) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const coreX = maxX >= minX ? rect.x + minX : rect.x;
  const coreY = maxY >= minY ? rect.y + minY : rect.y;
  const coreW = maxX >= minX ? maxX - minX + 1 : rect.w;
  const coreH = maxY >= minY ? maxY - minY + 1 : rect.h;

  // Frame the thing tightly (~10% breathing room) so a face or garment fills the small preview picture clearly.
  const padX = Math.max(6, Math.round(coreW * 0.10)), padY = Math.max(6, Math.round(coreH * 0.10));
  let boxW = Math.min(photo.width, coreW + padX * 2);
  let boxH = Math.min(photo.height, coreH + padY * 2);
  const aspect = tileW / tileH;
  if (boxW / boxH > aspect) boxH = Math.min(photo.height, Math.round(boxW / aspect));
  else boxW = Math.min(photo.width, Math.round(boxH * aspect));
  // If a tall or panoramic photo clamped one side of the framing box, trim the other side so the tile never stretches.
  if (boxW / boxH > aspect) boxW = Math.max(1, Math.min(boxW, Math.round(boxH * aspect)));
  else if (boxW / boxH < aspect) boxH = Math.max(1, Math.min(boxH, Math.round(boxW / aspect)));

  const cx = coreX + coreW / 2, cy = coreY + coreH / 2;
  const x0 = Math.max(0, Math.min(photo.width - boxW, Math.round(cx - boxW / 2)));
  const y0 = Math.max(0, Math.min(photo.height - boxH, Math.round(cy - boxH / 2)));

  // Downsample the crop and cover once to tile dimensions using one uniform scale (exact aspect preserved).
  const scale = Math.min(1, tileW / Math.max(1, boxW), tileH / Math.max(1, boxH));
  const outW = Math.max(24, Math.round(boxW * scale));
  const outH = Math.max(24, Math.round(boxH * scale));
  const cropData = new Uint8ClampedArray(outW * outH * 4);
  const cropCoverData = new Float32Array(outW * outH);

  for (let y = 0; y < outH; y += 1) {
    const sy0 = y0 + Math.floor(y * boxH / outH), sy1 = Math.max(sy0 + 1, y0 + Math.floor((y + 1) * boxH / outH));
    for (let x = 0; x < outW; x += 1) {
      const sx0 = x0 + Math.floor(x * boxW / outW), sx1 = Math.max(sx0 + 1, x0 + Math.floor((x + 1) * boxW / outW));
      let r = 0, g = 0, b = 0, m = 0, n = 0;
      for (let py = sy0; py < sy1 && py < photo.height; py += 1) {
        const my = py - rect.y;
        for (let px = sx0; px < sx1 && px < photo.width; px += 1) {
          const p = (py * photo.width + px) * 4;
          r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!;
          const mx = px - rect.x;
          if (mx >= 0 && my >= 0 && mx < rect.w && my < rect.h) m += cover.data[my * rect.w + mx]!;
          n += 1;
        }
      }
      const d = (y * outW + x) * 4;
      if (n) {
        cropData[d] = Math.round(r / n); cropData[d + 1] = Math.round(g / n); cropData[d + 2] = Math.round(b / n); cropData[d + 3] = 255;
        cropCoverData[y * outW + x] = m / n;
      }
    }
  }

  const smallPhoto: HandPhoto = { width: outW, height: outH, data: cropData };
  const smallCover: HandCover = { rect: { x: 0, y: 0, w: outW, h: outH }, data: cropCoverData };

  return materialEntry(material).swatches.map((swatch) => {
    const tileData = cropData.slice();
    const copy: HandPhoto = { width: outW, height: outH, data: tileData };
    const patch = renderNaturalTintPatch(smallPhoto, smallCover, {
      color: hexToLinearRgb(swatch.hex),
      natural: material,
      amount: 1,
      scale: 1,
      softEdges: false,
      bounceLight: true,
      specularRollOff: true,
    });
    if (patch) layPatch(copy, patch);
    return { name: swatch.name, hex: swatch.hex, width: outW, height: outH, data: tileData };
  });
}
