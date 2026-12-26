import { analyseLightBackground } from '@/lib/automation/agent/creativePartner/lightBackground';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { canShadowProductCutout } from './creativePartnerProductDraft';

/** What the starter thumbnails' own small copy of the photo shows about it. Read on this device; never stored or sent. */
export interface AskPhotoFacts {
  /** A cutout: clear pixels around solid ones, not a stray clear pixel or an evenly faded layer. */
  readonly transparent: boolean;
  /** Nothing painted yet (for example a new blank canvas): photo edits would have nothing to change. */
  readonly empty?: boolean;
  /** The backdrop at the photo's edges: already white, another plain light tone, or neither. */
  readonly backdrop: 'white' | 'light' | null;
  /** Whether on-device "Add a shadow" can run on this photo (flat raster + plain/transparent backdrop + room below). */
  readonly shadowEligible?: boolean;
}

/** Every channel of the backdrop's mean at or above this reads as white; JPEG noise keeps a white sweep just under 255. */
const WHITE_BACKDROP_MIN = 250;
/** A backdrop may pass on three edges, so a white wall above a table would; nearly the whole border must be white. */
const WHITE_BACKDROP_BORDER = 0.9;
const CUTOUT_MIN_SHARE = 0.01;

/** Fast pre-screen matching `estimateStudioSweepField`'s pale-neutral border gate so dark/busy scenes skip larger readbacks. */
export function borderCouldBeStudioSweep(photo: Readonly<{ width: number; height: number; data: Uint8Array }>): boolean {
  const { width, height, data } = photo;
  if (width < 4 || height < 4 || data.length !== width * height * 4) return false;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  const add = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    if (data[p + 3]! !== 255) return;
    hist[0]![data[p]!] += 1;
    hist[1]![data[p + 1]!] += 1;
    hist[2]![data[p + 2]!] += 1;
    count += 1;
  };
  for (let x = 0; x < width; x += 1) { add(x, 0); add(x, height - 1); }
  for (let y = 1; y < height - 1; y += 1) { add(0, y); add(width - 1, y); }
  if (count === 0) return false;
  const median = hist.map(channel => {
    let sum = 0;
    for (let v = 0; v < 256; v += 1) { sum += channel[v]!; if (sum >= count / 2) return v; }
    return 255;
  });
  return Math.min(...median) >= 135 && Math.max(...median) - Math.min(...median) <= 45;
}

export function readAskPhotoFacts(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>,
  options?: Readonly<{ flatRaster?: boolean; backdropSample?: Readonly<{ width: number; height: number; data: Uint8Array }> | null }>,
): AskPhotoFacts {
  const flatRaster = options?.flatRaster !== false;
  let clear = 0;
  let solid = 0;
  let nonClear = 0;
  for (let offset = 3; offset < photo.data.length; offset += 4) {
    const alpha = photo.data[offset]!;
    if (alpha === 0) clear += 1;
    else {
      if (alpha >= 8) nonClear += 1;
      if (alpha >= 240) solid += 1;
    }
  }
  if (nonClear === 0) return { transparent: false, empty: true, backdrop: null, shadowEligible: false };
  const least = photo.width * photo.height * CUTOUT_MIN_SHARE;
  if (clear > 0 && clear >= least && solid >= least) {
    const alpha = Uint8Array.from({ length: photo.width * photo.height }, (_, i) => photo.data[i * 4 + 3]!);
    return { transparent: true, backdrop: null, shadowEligible: flatRaster && canShadowProductCutout({ width: photo.width, height: photo.height, alpha }) };
  }
  const light = analyseLightBackground(photo);
  const white = light !== null && light.borderFraction >= WHITE_BACKDROP_BORDER && light.rgb.every(channel => channel >= WHITE_BACKDROP_MIN);
  // Matches the on-device contact shadow backdrop gate (cutoutBorderStatistics || estimateStudioSweepField)
  // using an adequate sample when available, never substituting `analyseLightBackground`.
  const probe = options?.backdropSample ?? photo;
  const plainBackdrop = cutoutBorderStatistics(probe) !== null
    || (probe.width >= 160 && probe.height >= 160 && estimateStudioSweepField(probe) !== null);
  return { transparent: false, backdrop: white ? 'white' : light ? 'light' : null, shadowEligible: flatRaster && plainBackdrop };
}

/**
 * Whether an edit put solid colour where the photo was clear, as a white background on a cutout does. The visible-change
 * test weighs each pixel by its lower alpha, so it reads that fill as no change at all.
 */
export function fillsClearPixels(before: Uint8Array, after: Uint8Array): boolean {
  let filled = 0;
  for (let offset = 3; offset < before.length; offset += 4) if (after[offset]! - before[offset]! >= 128) filled += 1;
  return filled >= before.length / 4 * CUTOUT_MIN_SHARE && filled > 0;
}
