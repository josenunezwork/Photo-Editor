export interface PhotoExposure { readonly mean: number; readonly median: number; readonly shadowsClipped: number; readonly highlightsClipped: number }

/** Display-resolution evidence, never a semantic verdict about a person or the photograph's intent. */
export interface PhotoMeasurements {
  readonly version: 1;
  readonly width: number;
  readonly height: number;
  readonly sharpness: number;
  readonly faceDetected?: boolean | null;
  /** Face rule that produced `faceDetected`; absent on records written before rule 2 (read as rule 1). */
  readonly faceVersion?: number;
  readonly sharpnessRegion: 'subject' | 'centre-weighted';
  readonly exposure: PhotoExposure;
  readonly noise: number;
  readonly colourCast: { readonly red: number; readonly green: number; readonly blue: number; readonly strength: number };
  readonly hash: string;
  readonly subject: { readonly area: number; readonly x: number; readonly y: number; readonly exposure?: PhotoExposure; readonly method?: 'provided-matte' | 'plain-background' | 'local-segmentation' } | null;
}
/** Rule 2 vetoes a face found on a product mark (mtc-triageface); it can only turn a detected face off. */
export const PHOTO_FACE_EVIDENCE_VERSION = 2;

export interface CachedPhotoMeasurements {
  readonly sourceKey: string;
  readonly fileKey: string;
  readonly evidence: PhotoMeasurements;
}
export interface MeasurementPixels { width: number; height: number; data: Uint8Array | Uint8ClampedArray }

/** A supplied matte must cover this decoded frame; absent segmentation is never guessed from contrast. */
export function measurePhoto({ width, height, data }: MeasurementPixels, subjectMatte?: Uint8Array, subjectMethod: 'provided-matte' | 'plain-background' | 'local-segmentation' = 'provided-matte'): PhotoMeasurements {
  const count = width * height;
  if (width < 3 || height < 3 || data.length !== count * 4 || (subjectMatte && subjectMatte.length !== count)) throw new Error('Invalid measurement frame.');
  const luma = new Float32Array(count), histogram = new Uint32Array(256), residualHistogram = new Uint32Array(256);
  let mean = 0, visible = 0, dark = 0, light = 0, red = 0, green = 0, blue = 0, neutral = 0;
  let area = 0, subjectX = 0, subjectY = 0, subjectMean = 0, subjectDark = 0, subjectLight = 0;
  const subjectHistogram = new Float64Array(256);
  for (let i = 0; i < count; i++) {
    const offset = i * 4, r = data[offset] / 255, g = data[offset + 1] / 255, b = data[offset + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[i] = y * 255;
    if (data[offset + 3] < 128) continue;
    visible++; mean += y; histogram[Math.round(y * 255)]++;
    if (y <= 3 / 255) dark++;
    if (y >= 252 / 255) light++;
    // Midtone, low-chroma pixels give a cast clue without treating a saturated scene as neutral.
    if (y > 0.15 && y < 0.85 && Math.max(r, g, b) - Math.min(r, g, b) < 0.16) { red += r; green += g; blue += b; neutral++; }
    const weight = (subjectMatte?.[i] ?? 0) / 255;
    area += weight; subjectMean += weight * y; subjectHistogram[Math.round(y * 255)] += weight;
    if (y <= 3 / 255) subjectDark += weight;
    if (y >= 252 / 255) subjectLight += weight;
    subjectX += weight * ((i % width + 0.5) / width); subjectY += weight * ((Math.floor(i / width) + 0.5) / height);
  }
  let weighted = 0, sum = 0, square = 0, residualCount = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (data[i * 4 + 3] < 128 || data[(i - 1) * 4 + 3] < 128 || data[(i + 1) * 4 + 3] < 128 || data[(i - width) * 4 + 3] < 128 || data[(i + width) * 4 + 3] < 128) continue;
    const lap = luma[i - 1] + luma[i + 1] + luma[i - width] + luma[i + width] - 4 * luma[i];
    const dx = (x + 0.5) / width - 0.5, dy = (y + 0.5) / height - 0.5;
    const weight = area > 0 ? (subjectMatte?.[i] ?? 0) / 255 : 0.2 + Math.exp(-8 * (dx * dx + dy * dy));
    weighted += weight; sum += lap * weight; square += lap * lap * weight;
    const gradient = Math.abs(luma[i - 1] - luma[i + 1]) + Math.abs(luma[i - width] - luma[i + width]);
    if (gradient < 12) { residualHistogram[Math.min(255, Math.round(Math.abs(lap)))]++; residualCount++; }
  }
  const quantile = (bins: Uint32Array | Float64Array, total: number) => { let accumulated = 0; for (let i = 0; i < bins.length; i++) { accumulated += bins[i]; if (accumulated >= Math.max(1, total / 2)) return i; } return 0; };
  const channels = neutral ? [red / neutral, green / neutral, blue / neutral] : [0, 0, 0];
  const average = (channels[0] + channels[1] + channels[2]) / 3;
  return { version: 1, width, height, sharpness: weighted ? Math.max(0, square / weighted - (sum / weighted) ** 2) : 0,
    sharpnessRegion: area > 0 ? 'subject' : 'centre-weighted',
    exposure: { mean: mean / Math.max(1, visible), median: quantile(histogram, visible) / 255, shadowsClipped: dark / Math.max(1, visible), highlightsClipped: light / Math.max(1, visible) },
    noise: quantile(residualHistogram, residualCount) / (0.6745 * Math.sqrt(20)),
    colourCast: { red: channels[0] - average, green: channels[1] - average, blue: channels[2] - average,
      strength: neutral / Math.max(1, visible) >= 0.05 ? Math.max(...channels) - Math.min(...channels) : 0 },
    hash: perceptualHash(luma, width, height), subject: area ? { area: area / Math.max(1, visible), x: subjectX / area, y: subjectY / area, method: subjectMethod,
      exposure: { mean: subjectMean / area, median: quantile(subjectHistogram, area) / 255, shadowsClipped: subjectDark / area, highlightsClipped: subjectLight / area } } : null };
}

/** Low-frequency DCT hash tolerates JPEG changes; the grouping also checks exposure to reject uniform frames. */
function perceptualHash(luma: Float32Array, width: number, height: number): string {
  const sample = new Float64Array(32 * 32), weights = new Float64Array(32 * 32);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const cell = Math.min(31, Math.floor(y * 32 / height)) * 32 + Math.min(31, Math.floor(x * 32 / width));
    sample[cell] += luma[y * width + x]; weights[cell]++;
  }
  for (let i = 0; i < sample.length; i++) sample[i] /= Math.max(1, weights[i]);
  const horizontal = new Float64Array(32 * 8), cosine = new Float64Array(32 * 8);
  for (let u = 0; u < 8; u++) for (let x = 0; x < 32; x++) cosine[u * 32 + x] = Math.cos((2 * x + 1) * u * Math.PI / 64);
  for (let y = 0; y < 32; y++) for (let u = 0; u < 8; u++) for (let x = 0; x < 32; x++) horizontal[y * 8 + u] += sample[y * 32 + x] * cosine[u * 32 + x];
  const values: number[] = [];
  for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let sum = 0; for (let y = 0; y < 32; y++) sum += horizontal[y * 8 + u] * cosine[v * 32 + y]; values.push(u + v === 0 ? 0 : sum); }
  // Quantization noise must not turn numerically empty DCT bands into image evidence.
  const floor = Math.max(...values.map(Math.abs)) * 0.01;
  for (let i = 0; i < values.length; i++) if (Math.abs(values[i]) < floor) values[i] = 0;
  const median = [...values.slice(1)].sort((a, b) => a - b)[31];
  let hash = '';
  for (let i = 0; i < 64; i += 4) { let nibble = 0; for (let bit = 0; bit < 4; bit++) nibble = nibble * 2 + (values[i + bit] > median ? 1 : 0); hash += nibble.toString(16); }
  return hash;
}

export function hashDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/u.test(a) || !/^[0-9a-f]{16}$/u.test(b)) return 64;
  let distance = 0;
  for (let i = 0; i < 16; i++) { let bits = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (bits) { distance++; bits &= bits - 1; } }
  return distance;
}
