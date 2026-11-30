// Internal evidence renderer for runInterleavedAb.ts. Everything runs on retained local pixels.
import { readFile } from 'node:fs/promises';
import { isRecord } from '@/lib/guards';
import { cropRgba, readImageRgba, type RgbaImage } from './imageIo';
import { renderPairSheet } from './pairwiseJudge';
import type { EvalBox } from './types';

export interface OverlayFit {
  readonly alpha: number;
  readonly crop: RgbaImage;
  readonly mask: RgbaImage;
}

export async function readOverlayFits(receipt: string, asset: (name: string) => Promise<string>): Promise<OverlayFit[]> {
  const raw: unknown = JSON.parse(await readFile(receipt, 'utf8'));
  if (!isRecord(raw) || !Array.isArray(raw.routes)) throw new Error('Invalid removal route receipt.');
  const fits: OverlayFit[] = [];
  for (const route of raw.routes) {
    if (!isRecord(route) || route.kind !== 'remove-mark' || route.outcome !== 'pixels' || !isRecord(route.measurements)) continue;
    const { overlayAlpha, overlayFitMae } = route.measurements;
    if (typeof overlayAlpha !== 'number' || overlayAlpha <= 0 || overlayAlpha >= 1
      || typeof overlayFitMae !== 'number' || !Number.isFinite(overlayFitMae) || overlayFitMae < 0) continue;
    if (typeof route.cropFile !== 'string' || typeof route.groundingFile !== 'string') throw new Error('Fitted removal has no source crop or grounding mask.');
    const crop = await readImageRgba(await asset(route.cropFile));
    const mask = await readImageRgba(await asset(route.groundingFile));
    if (crop.width !== mask.width || crop.height !== mask.height) throw new Error('Fitted removal crop and mask grids differ.');
    fits.push({ alpha: overlayAlpha, crop, mask });
  }
  return fits;
}

const pixelBytes = (image: RgbaImage) => Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength);

/** Registers old receipts which preserve the crop bytes but do not record the crop's source origin. */
export function registerOverlayCrop(source: RgbaImage, crop: RgbaImage): EvalBox | null {
  const maxX = source.width - crop.width;
  const maxY = source.height - crop.height;
  const sourceBytes = pixelBytes(source);
  const cropBytes = pixelBytes(crop);
  const rowLength = crop.width * 4;
  const row = Math.floor(crop.height / 2);
  const marker = cropBytes.subarray(row * rowLength, (row + 1) * rowLength);
  let match: EvalBox | null = null;
  for (let start = sourceBytes.indexOf(marker, row * source.width * 4); start >= 0; start = sourceBytes.indexOf(marker, start + 4)) {
    if (start % 4) {
      start -= start % 4;
      continue;
    }
    const x = (start / 4) % source.width;
    const y = Math.floor(start / 4 / source.width) - row;
    if (y > maxY) break;
    if (x > maxX) continue;
    let fullMatch = true;
    for (let index = 0; index < crop.height && fullMatch; index++) {
      const offset = ((y + index) * source.width + x) * 4;
      fullMatch = sourceBytes.subarray(offset, offset + rowLength).equals(cropBytes.subarray(index * rowLength, (index + 1) * rowLength));
    }
    if (!fullMatch) continue;
    if (match) return null;
    match = { x, y, width: crop.width, height: crop.height };
  }
  return match;
}

const linear = Float64Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

export function overlayGradientStrip(fit: OverlayFit, left: RgbaImage, right: RgbaImage, box: EvalBox) {
  const source = fit.crop;
  const draft = [cropRgba(left, box), cropRgba(right, box)];
  const { width, height } = source;
  const pixels = () => ({ width, height, data: new Uint8Array(width * height * 4).fill(255) });
  const gradient = pixels();
  const residuals = [pixels(), pixels()] as const;
  const planes = [gradient, ...residuals];
  const transmission = 1 - fit.alpha;
  let comparedEdges = 0;
  const error = [0, 0];

  // Subtracting two pixels inside the same stroke cancels the fitted ink term from alpha compositing.
  // Use only mask interiors so the blend model does not mistake a glyph outline for backdrop structure.
  const interior = (i: number) =>
    fit.mask.data[i + 3] !== 0
    && fit.mask.data[i - 4 + 3] !== 0 && fit.mask.data[i + 4 + 3] !== 0
    && fit.mask.data[i - 4 * width + 3] !== 0 && fit.mask.data[i + 4 * width + 3] !== 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const magnitude = [0, 0, 0];
      let supported = false;
      if (x > 0 && y > 0 && x < width - 1 && y < height - 1 && interior(i)) {
        for (const next of [x < width - 2 ? i + 4 : null, y < height - 2 ? i + width * 4 : null]) {
          if (next === null || !interior(next)) continue;
          supported = true;
          comparedEdges++;
          for (let channel = 0; channel < 3; channel++) {
            const delta = (image: RgbaImage) => linear[image.data[next + channel]!]! - linear[image.data[i + channel]!]!;
            const expected = delta(source);
            magnitude[0] = Math.max(magnitude[0]!, Math.abs(expected));
            for (let arm = 0; arm < draft.length; arm++) {
              const residual = Math.abs(expected - transmission * delta(draft[arm]!));
              magnitude[arm + 1] = Math.max(magnitude[arm + 1]!, residual);
              error[arm] = error[arm]! + residual;
            }
          }
        }
      }
      planes.forEach(({ data }, column) => {
        const intensity = supported ? Math.min(255, Math.round(8 * 255 * magnitude[column]!)) : 32;
        data.fill(intensity, i, i + 3);
      });
    }
  }
  return { source: gradient, left: residuals[0], right: residuals[1], comparedEdges,
    meanResidual: comparedEdges ? error.map(sum => sum / (3 * comparedEdges)) : null };
}

export function nativeAbCrop(source: RgbaImage, left: RgbaImage | null, right: RgbaImage | null, box?: EvalBox) {
  const crop = (image: RgbaImage) => {
    const width = Math.min(box?.width ?? 200, image.width);
    const height = Math.min(box?.height ?? 200, image.height);
    const x = Math.max(0, Math.min(box?.x ?? Math.floor((image.width - width) / 2), image.width - width));
    const y = Math.max(0, Math.min(box?.y ?? Math.floor((image.height - height) / 2), image.height - height));
    return cropRgba(image, { x, y, width, height });
  };
  const sourceCrop = crop(source);
  const blank = { width: 1, height: 1, data: new Uint8Array([32, 32, 32, 255]) };
  const tiles = [sourceCrop, left && crop(left) || blank, right && crop(right) || blank];
  return renderPairSheet([tiles], Math.max(...tiles.map(tile => tile.width)), Math.max(...tiles.map(tile => tile.height)));
}
