import { LINEAR, percentile, type ExposureEvidence, type PhotoSampleDimensions, type PhotoStatistics } from './photoStatistics';

/** A blown pixel is bright and has a channel at its limit: a vivid red label reaches 255 without being blown out. */
const BLOWN_BYTE = 254, BLOWN_MIN_LUMINANCE = 0.6;
/** Bytes a backdrop pixel may differ from the backdrop's own tone: a studio sweep falls off this much. */
const BACKDROP_TOLERANCE = 28;

/**
 * Adds the exposure evidence to statistics measured from the same pixels. Only Ask's open photo calls this: without it
 * `autoCorrection` keeps the rule that catalogue batches and project sets run on, so never call it for those.
 */
export function withExposureEvidence(
  stats: PhotoStatistics | null,
  rgba: Uint8Array | Uint8ClampedArray,
  coverage?: Uint8Array,
  dimensions?: PhotoSampleDimensions,
): PhotoStatistics | null {
  if (!stats) return null;
  const pixels = rgba.length / 4;
  const seen = (i: number) => rgba[i * 4 + 3] !== 0 && !(coverage && coverage[i] === 0);
  const lightOf = (i: number) => 0.2126 * LINEAR[rgba[i * 4]!]! + 0.7152 * LINEAR[rgba[i * 4 + 1]!]! + 0.0722 * LINEAR[rgba[i * 4 + 2]!]!;
  let blown = 0;
  for (let i = 0; i < pixels; i++) {
    if (seen(i) && Math.max(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) >= BLOWN_BYTE && lightOf(i) >= BLOWN_MIN_LUMINANCE) blown++;
  }
  const backdrop = !coverage && dimensions && dimensions.width * dimensions.height === pixels
    ? measureEvenBackdrop(rgba, dimensions, seen, lightOf) : { backdropLuminance: null, product: null };
  return Object.freeze({ ...stats, exposureEvidence: Object.freeze({ blownFraction: blown / stats.sampleCount, ...backdrop }) });
}

function measureEvenBackdrop(
  rgba: Uint8Array | Uint8ClampedArray,
  { width, height }: PhotoSampleDimensions,
  seen: (i: number) => boolean,
  lightOf: (i: number) => number,
): Pick<ExposureEvidence, 'backdropLuminance' | 'product'> {
  const none = { backdropLuminance: null, product: null };
  const inBorder = (i: number) => {
    const x = i % width, y = Math.floor(i / width);
    return x < width * 0.1 || x >= width * 0.9 || y < height * 0.1 || y >= height * 0.9;
  };
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let border = 0;
  for (let i = 0; i < width * height; i++) {
    if (!inBorder(i) || !seen(i)) continue;
    border++;
    channels.forEach((histogram, c) => { histogram[rgba[i * 4 + c]!]!++; });
  }
  if (border < 16) return none;
  const tone = channels.map(histogram => Math.round(percentile(histogram, border, 0.5) * 255));
  const subject = new Uint32Array(4096);
  let evenBorder = 0, standing = 0, total = 0;
  for (let i = 0; i < width * height; i++) {
    if (!seen(i)) continue;
    total++;
    if (tone.every((byte, c) => Math.abs(rgba[i * 4 + c]! - byte) <= BACKDROP_TOLERANCE)) { if (inBorder(i)) evenBorder++; continue; }
    standing++;
    subject[Math.round(lightOf(i) * 4095)]!++;
  }
  if (evenBorder < border * 0.75) return none;
  return {
    backdropLuminance: 0.2126 * LINEAR[tone[0]!]! + 0.7152 * LINEAR[tone[1]!]! + 0.0722 * LINEAR[tone[2]!]!,
    product: standing < total * 0.05 ? null
      : Object.freeze({ medianLuminance: percentile(subject, standing, 0.5), highLuminance: percentile(subject, standing, 0.95) }),
  };
}
