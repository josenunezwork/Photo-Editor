import { measurePhoto, type MeasurementPixels } from '@/lib/library/photoMeasurements';
import { hashDistance } from '@/lib/library/photoHashDistance';

export const SIGNATURE_INPUT_EDGE = 128;
const SIGNATURE_EDGE = SIGNATURE_INPUT_EDGE / 2;
const TILE_EDGE = 8;
const TILES_PER_ROW = SIGNATURE_EDGE / TILE_EDGE;
const CHANNELS = 4;
const MAX_REGISTERED_SIGNATURES = 48;

interface Crop { left: number; top: number; right: number; bottom: number }

const CROPS: readonly Crop[] = [
  ...[0.02, 0.01, 0.03, 0.021, 0.019].map(inset => ({ left: inset, top: inset, right: inset, bottom: inset })),
  ...[0.02, 0.03].flatMap(inset => [
    { left: inset, top: 0, right: 0, bottom: 0 }, { left: 0, top: 0, right: inset, bottom: 0 },
    { left: 0, top: inset, right: 0, bottom: 0 }, { left: 0, top: 0, right: 0, bottom: inset },
    { left: inset, top: 0, right: inset, bottom: 0 }, { left: 0, top: inset, right: 0, bottom: inset },
  ]),
];

export interface DuplicateSignature {
  readonly hash: string;
  readonly mean: number;
  readonly pixels: Uint8Array;
  readonly input: MeasurementPixels['data'];
}

export function duplicateSignature(frame: MeasurementPixels): DuplicateSignature {
  const pixels = sample(frame.data, { left: 0, top: 0, right: 0, bottom: 0 });
  const evidence = measurePhoto({ data: pixels, width: SIGNATURE_EDGE, height: SIGNATURE_EDGE });
  return { pixels, input: frame.data, hash: evidence.hash, mean: evidence.exposure.mean };
}

function interpolate(pixels: DuplicateSignature['input'], x: number, y: number, channel: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const dx = x - x0, dy = y - y0;
  const top = (y0 * SIGNATURE_INPUT_EDGE + x0) * CHANNELS + channel;
  const bottom = top + SIGNATURE_INPUT_EDGE * CHANNELS;
  return (pixels[top] * (1 - dx) + pixels[top + CHANNELS] * dx) * (1 - dy)
    + (pixels[bottom] * (1 - dx) + pixels[bottom + CHANNELS] * dx) * dy;
}

function sample(pixels: DuplicateSignature['input'], crop: Crop): Uint8Array {
  const result = new Uint8Array(SIGNATURE_EDGE ** 2 * CHANNELS);
  for (let y = 0; y < SIGNATURE_EDGE; y++) {
    const sy = crop.top * SIGNATURE_INPUT_EDGE + (2 * y + 1) * (1 - crop.top - crop.bottom) - 0.5;
    for (let x = 0; x < SIGNATURE_EDGE; x++) {
      const sx = crop.left * SIGNATURE_INPUT_EDGE + (2 * x + 1) * (1 - crop.left - crop.right) - 0.5;
      const offset = (y * SIGNATURE_EDGE + x) * CHANNELS;
      for (let c = 0; c < CHANNELS; c++) result[offset + c] = Math.round(interpolate(pixels, sx, sy, c));
    }
  }
  return result;
}

// Store registered variants only during one comparison pass. Most photos never need them.
export class DuplicateSignatureMatcher {
  private readonly crops = new Map<DuplicateSignature, Map<Crop, Uint8Array>>();

  private variant(signature: DuplicateSignature, crop: Crop): Uint8Array {
    let variants = this.crops.get(signature);
    if (!variants) {
      if (this.crops.size >= MAX_REGISTERED_SIGNATURES) this.crops.delete(this.crops.keys().next().value!);
      variants = new Map();
      this.crops.set(signature, variants);
    }
    let pixels = variants.get(crop);
    if (!pixels) { pixels = sample(signature.input, crop); variants.set(crop, pixels); }
    return pixels;
  }

  matches(a: DuplicateSignature, b: DuplicateSignature, ratio: number): boolean {
    if (Math.abs(Math.log(ratio)) > 0.065 || Math.abs(a.mean - b.mean) > 0.065 || hashDistance(a.hash, b.hash) > 16) return false;
    if (similarPixels(a.pixels, b.pixels, 5, 16)) return true;
    // Registration resamples an already compressed thumbnail. Allow more error at sharp edges and still
    // require every tile to agree.
    for (const crop of CROPS) {
      const cropRatio = (1 - crop.left - crop.right) / (1 - crop.top - crop.bottom);
      if (Math.abs(Math.log(ratio * cropRatio)) <= 0.025 && similarPixels(this.variant(a, crop), b.pixels, 7.5, 21)) return true;
      if (Math.abs(Math.log(ratio / cropRatio)) <= 0.025 && similarPixels(a.pixels, this.variant(b, crop), 7.5, 21)) return true;
    }
    return false;
  }
}

function similarPixels(a: Uint8Array, b: Uint8Array, maxImageRms: number, maxTileRms: number): boolean {
  // White space can hide a different finish or door layout in a whole-frame
  // average. Require agreement both across the image and within small tiles.
  const tileLimit = TILE_EDGE ** 2 * maxTileRms ** 2;
  const imageLimit = SIGNATURE_EDGE ** 2 * maxImageRms ** 2;
  let imageError = 0;
  for (let tileY = 0; tileY < TILES_PER_ROW; tileY++) {
    for (let tileX = 0; tileX < TILES_PER_ROW; tileX++) {
      let tileError = 0;
      for (let y = tileY * TILE_EDGE; y < (tileY + 1) * TILE_EDGE; y++) {
        for (let x = tileX * TILE_EDGE; x < (tileX + 1) * TILE_EDGE; x++) {
          const i = (y * SIGNATURE_EDGE + x) * CHANNELS;
          const distance = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]),
            Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
          tileError += distance * distance;
        }
        if (tileError > tileLimit) return false;
      }
      imageError += tileError;
      if (imageError > imageLimit) return false;
    }
  }
  return true;
}
