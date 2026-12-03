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

function exactOverlayCrop(source: RgbaImage, crop: RgbaImage): EvalBox | null | undefined {
  const maxX = source.width - crop.width;
  const maxY = source.height - crop.height;
  const sourceBytes = pixelBytes(source);
  const cropBytes = pixelBytes(crop);
  const rowLength = crop.width * 4;
  const row = Math.floor(crop.height / 2);
  const marker = cropBytes.subarray(row * rowLength, (row + 1) * rowLength);
  let match: EvalBox | undefined;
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

const ANCHOR_SPAN = 12;
const MAX_ANCHOR_HITS = 200;
const MAX_ORIGINS = 2_000;

function sampleOffsets(length: number, limit: number) {
  const count = Math.min(length, limit);
  return Array.from({ length: count }, (_, i) => count === 1 ? 0 : Math.round(i * (length - 1) / (count - 1)));
}

function maskChannel(crop: RgbaImage, mask?: RgbaImage): number | null {
  if (!mask || mask.width !== crop.width || mask.height !== crop.height) return null;
  // Archived masks store strength in grayscale with opaque alpha. Other masks encode strength in alpha.
  for (let i = 3; i < mask.data.length; i += 4) {
    if (mask.data[i] !== 255) return 3;
  }
  return 0;
}

function overlayAnchorOrigins(source: RgbaImage, crop: RgbaImage, strength: Uint8Array) {
  const sourceBytes = pixelBytes(source);
  const cropBytes = pixelBytes(crop);
  const maxX = source.width - crop.width;
  const maxY = source.height - crop.height;
  const span = Math.min(ANCHOR_SPAN, crop.width);
  const lastColumn = crop.width - span;
  const maskedRows: number[] = [];
  for (let y = 0; y < crop.height; y++) {
    if (strength.subarray(y * crop.width, (y + 1) * crop.width).some(value => value > 0)) maskedRows.push(y);
  }
  const rows = new Set([...sampleOffsets(crop.height, 7), ...sampleOffsets(maskedRows.length, 7).map(i => maskedRows[i]!)]);
  const origins = new Set<number>();
  for (const y of rows) {
    const maskedColumns: number[] = [];
    for (let x = 0; x < crop.width; x++) {
      if (strength[y * crop.width + x]) maskedColumns.push(x);
    }
    const columns = new Set([
      ...sampleOffsets(lastColumn + 1, 11),
      ...sampleOffsets(maskedColumns.length, 5).map(i => Math.max(0, Math.min(lastColumn, maskedColumns[i]! - Math.floor(span / 2)))),
    ]);
    const anchors = [...columns].map(x => {
      const start = (y * crop.width + x) * 4;
      const marker = cropBytes.subarray(start, start + span * 4);
      const distinct = new Set<number>();
      for (let offset = 0; offset < marker.length; offset += 4) distinct.add(marker.readUInt32LE(offset));
      return { x, marker, diversity: distinct.size };
    }).filter(anchor => anchor.diversity > 1).sort((a, b) => b.diversity - a.diversity);
    // Flat spans and repeated stripes can exhaust the search budget before a distinctive anchor runs.
    for (const anchor of anchors) {
      const hits: number[] = [];
      for (let start = sourceBytes.indexOf(anchor.marker, y * source.width * 4);
        start >= 0; start = sourceBytes.indexOf(anchor.marker, start + 1)) {
        if (start % 4 !== 0) continue;
        const pixel = start / 4;
        const oy = Math.floor(pixel / source.width) - y;
        if (oy > maxY) break;
        const ox = pixel % source.width - anchor.x;
        if (ox < 0 || ox > maxX) continue;
        hits.push(oy * source.width + ox);
        if (hits.length > MAX_ANCHOR_HITS) break;
      }
      if (hits.length > MAX_ANCHOR_HITS) continue;
      for (const hit of hits) {
        origins.add(hit);
        if (origins.size === MAX_ORIGINS) return origins;
      }
    }
  }
  return origins;
}

/** Registers saved crops against the source, including crops from later layers with edited margins. */
export function registerOverlayCrop(source: RgbaImage, crop: RgbaImage, mask?: RgbaImage): EvalBox | null {
  const { width, height } = crop;
  if (width <= 0 || height <= 0 || width > source.width || height > source.height) return null;
  const exact = exactOverlayCrop(source, crop);
  if (exact !== undefined) return exact;

  const channel = maskChannel(crop, mask);
  const strength = new Uint8Array(width * height);
  let coreSize = 0;
  if (mask && channel !== null) {
    for (let i = 0; i < strength.length; i++) {
      const value = mask.data[i * 4 + channel]!;
      strength[i] = value;
      if (value > 127) coreSize++;
    }
  }
  const origins = overlayAnchorOrigins(source, crop, strength);
  // A truncated search cannot establish the gap to the runner-up.
  if (!origins.size || origins.size === MAX_ORIGINS) return null;
  const aligned = source.data.byteOffset % 4 === 0 && crop.data.byteOffset % 4 === 0;
  const sourcePixels = aligned ? new Uint32Array(source.data.buffer, source.data.byteOffset, source.width * source.height) : null;
  const cropPixels = aligned ? new Uint32Array(crop.data.buffer, crop.data.byteOffset, strength.length) : null;
  const sourceBytes = pixelBytes(source);
  const cropBytes = pixelBytes(crop);
  let best: { x: number; y: number; full: number; core: number } | null = null;
  let secondFull = 0;
  for (const origin of origins) {
    const x = origin % source.width;
    const y = Math.floor(origin / source.width);
    let full = 0;
    let core = 0;
    for (let row = 0; row < height; row++) {
      const offset = origin + row * source.width;
      const cropOffset = row * width;
      for (let col = 0; col < width; col++) {
        const i = cropOffset + col;
        const j = offset + col;
        const equal = sourcePixels && cropPixels ? sourcePixels[j] === cropPixels[i]
          : sourceBytes.readUInt32LE(j * 4) === cropBytes.readUInt32LE(i * 4);
        if (!equal) continue;
        full++;
        if (strength[i]! > 127) core++;
      }
    }
    if (!best || full > best.full || (full === best.full && core > best.core)) {
      secondFull = best?.full ?? 0;
      best = { x, y, full, core };
    } else {
      secondFull = Math.max(secondFull, full);
    }
  }
  if (!best || best.full < 0.35 * strength.length || best.full - secondFull < 0.15 * strength.length
    || (coreSize ? best.core < 0.50 * coreSize : best.full < 0.50 * strength.length)) return null;
  return { x: best.x, y: best.y, width, height };
}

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
            // The fitted worker alpha describes RGB code values, so applying linear-light conversion here would change the model.
            const delta = (image: RgbaImage) => image.data[next + channel]! - image.data[i + channel]!;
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
        const intensity = supported ? Math.min(255, Math.round(8 * magnitude[column]!)) : 32;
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
