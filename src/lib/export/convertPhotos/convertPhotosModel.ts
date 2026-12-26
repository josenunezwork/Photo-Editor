import { formatExportBytes } from '@/lib/export/exportByteText';
import { FOREIGN_IMAGE_EXTENSIONS } from '@/lib/image/foreignImageFormat';
import { RASTER_IMAGE_EXTENSIONS } from '@/lib/image/openableImageFile';

export type ConvertOutputFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'pdf';
export type ConvertPdfMode = 'one-file' | 'one-each';
export type ConvertSizeMode = 'original' | 'longest-side' | 'percent';
export type ConvertQualityMode = 'quality' | 'max-kb';
export type ConvertMetadataMode = 'remove' | 'keep';
export type ConvertNamingMode = 'original' | 'suffix' | 'number';

export interface ConvertSettings {
  readonly format: ConvertOutputFormat;
  readonly pdfMode: ConvertPdfMode;
  readonly sizeMode: ConvertSizeMode;
  /** Target longest side in pixels when `sizeMode === 'longest-side'`. */
  readonly longestSidePx: number;
  /** Target percentage (1–100) when `sizeMode === 'percent'`. */
  readonly percent: number;
  readonly qualityMode: ConvertQualityMode;
  /** Quality percentage (10–100) when `qualityMode === 'quality'`. */
  readonly quality: number;
  /** Maximum file size in kilobytes (1 KB = 1,000 bytes) when `qualityMode === 'max-kb'`. */
  readonly maxKb: number;
  readonly metadata: ConvertMetadataMode;
  readonly namingMode: ConvertNamingMode;
  readonly nameSuffix: string;
  readonly namePrefix: string;
  readonly startNumber: number;
  /** Output filename when `format === 'pdf'` and `pdfMode === 'one-file'`. */
  readonly combinedPdfName: string;
}

export const DEFAULT_CONVERT_SETTINGS: ConvertSettings = Object.freeze({
  format: 'jpeg',
  pdfMode: 'one-file',
  sizeMode: 'original',
  longestSidePx: 2048,
  percent: 50,
  qualityMode: 'quality',
  quality: 85,
  maxKb: 500,
  metadata: 'remove',
  namingMode: 'original',
  nameSuffix: '-converted',
  namePrefix: 'photo',
  startNumber: 1,
  combinedPdfName: 'converted-photos',
});

export const CONVERT_MAX_WORKERS = 4;
export const CONVERT_KB_BYTES = 1_000;
export const CONVERT_MIN_KB = 10;
export const CONVERT_MAX_KB = 50_000;
export const CONVERT_MIN_LONGEST_SIDE = 32;
export const CONVERT_MAX_LONGEST_SIDE = 16_384;
export const CONVERT_MIN_PERCENT = 1;
export const CONVERT_MAX_PERCENT = 100;
export const CONVERT_MIN_QUALITY = 10;
export const CONVERT_MAX_QUALITY = 100;
/** Quality floor tried at requested dimensions before reducing dimensions to fit a kB cap. */
export const CONVERT_CAP_QUALITY_FLOOR = 55;
/** Smallest longest side tried when shrinking to satisfy a strict kB cap. */
export const CONVERT_CAP_MIN_LONG_EDGE = 128;

const CONVERTIBLE_EXTENSIONS: readonly string[] = [
  ...RASTER_IMAGE_EXTENSIONS,
  ...FOREIGN_IMAGE_EXTENSIONS,
];

const CONVERTIBLE_MIME_PREFIX = /^image\/(?!.*(?:svg|photoshop|psd|openraster))/iu;

/** Accepts all raster and foreign photo files (including HEIC, TIFF, RAW) and excludes layered/vector formats. */
export function isConvertiblePhotoFile(file: Pick<File, 'name' | 'type'>): boolean {
  const lower = file.name.toLowerCase();
  if (CONVERTIBLE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return true;
  if (/\.(?:psd|psb|ora|svg|gimpshop|gates|gimpshoproj|gatesproject|pdf|xcf)$/iu.test(lower)) return false;
  return Boolean(file.type && CONVERTIBLE_MIME_PREFIX.test(file.type));
}

/** Input `accept` attribute covering every photo format the app reads. */
export const CONVERT_FILE_ACCEPT = [
  ...CONVERTIBLE_EXTENSIONS,
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/tiff',
  'image/bmp',
  'image/gif',
].join(',');

export function convertOutputExtension(format: ConvertOutputFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

export function convertOutputMime(format: ConvertOutputFormat): string {
  switch (format) {
    case 'jpeg': return 'image/jpeg';
    case 'png': return 'image/png';
    case 'webp': return 'image/webp';
    case 'avif': return 'image/avif';
    case 'pdf': return 'application/pdf';
  }
}

// eslint-disable-next-line no-control-regex -- strips control chars and filesystem separators from user-entered names.
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f/\\:*?"<>|]/gu;

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw.replace(UNSAFE_NAME_CHARS, '').trim().replace(/^\.+/, '');
  return cleaned.length > 0 ? cleaned.slice(0, 180) : fallback;
}

function fileStem(name: string): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  return sanitizeSegment(stem, 'photo');
}

export function combinedPdfFileName(name: string): string {
  const stripped = name.trim().replace(/\.pdf$/iu, '');
  return `${sanitizeSegment(stripped, 'converted-photos')}.pdf`;
}

/**
 * Generates unique, safe output file names matching the chosen naming mode (`original`, `suffix`, or `number`).
 * Duplicate names within the same batch automatically receive ` (2)`, ` (3)` suffixes.
 */
export function planConvertedFileNames(
  files: readonly Pick<File, 'name'>[],
  settings: Pick<ConvertSettings, 'format' | 'namingMode' | 'nameSuffix' | 'namePrefix' | 'startNumber'>,
): string[] {
  const ext = convertOutputExtension(settings.format);
  const start = Number.isFinite(settings.startNumber) ? Math.max(0, Math.round(settings.startNumber)) : 1;
  const maxNumber = start + Math.max(0, files.length - 1);
  const padWidth = Math.max(2, String(maxNumber).length);
  const prefix = sanitizeSegment(settings.namePrefix, 'photo');
  const suffix = settings.nameSuffix.replace(UNSAFE_NAME_CHARS, '').slice(0, 64);

  const used = new Set<string>();
  return files.map((file, index) => {
    let base: string;
    if (settings.namingMode === 'number') {
      const seq = String(start + index).padStart(padWidth, '0');
      base = `${prefix}-${seq}`;
    } else if (settings.namingMode === 'suffix') {
      base = `${fileStem(file.name)}${suffix}`;
    } else {
      base = fileStem(file.name);
    }

    let candidate = `${base}.${ext}`;
    let key = candidate.normalize('NFC').toLowerCase();
    if (used.has(key)) {
      let copy = 2;
      while (used.has(`${base} (${copy}).${ext}`.normalize('NFC').toLowerCase())) {
        copy += 1;
      }
      candidate = `${base} (${copy}).${ext}`;
      key = candidate.normalize('NFC').toLowerCase();
    }
    used.add(key);
    return candidate;
  });
}

export interface TargetDimensions {
  readonly width: number;
  readonly height: number;
  readonly resized: boolean;
}

/** Computes output dimensions for `original`, `longest-side` (never upscales), or `percent`. */
export function computeTargetDimensions(
  sourceWidth: number,
  sourceHeight: number,
  settings: Pick<ConvertSettings, 'sizeMode' | 'longestSidePx' | 'percent'>,
): TargetDimensions {
  if (settings.sizeMode === 'longest-side') {
    const maxEdge = Math.max(CONVERT_MIN_LONGEST_SIDE, Math.min(CONVERT_MAX_LONGEST_SIDE, Math.round(settings.longestSidePx)));
    const currentLong = Math.max(sourceWidth, sourceHeight);
    if (currentLong <= maxEdge) {
      return { width: sourceWidth, height: sourceHeight, resized: false };
    }
    const scale = maxEdge / currentLong;
    return {
      width: Math.max(1, Math.round(sourceWidth * scale)),
      height: Math.max(1, Math.round(sourceHeight * scale)),
      resized: true,
    };
  }
  if (settings.sizeMode === 'percent') {
    const pct = Math.max(CONVERT_MIN_PERCENT, Math.min(CONVERT_MAX_PERCENT, Math.round(settings.percent)));
    if (pct >= 100) {
      return { width: sourceWidth, height: sourceHeight, resized: false };
    }
    const scale = pct / 100;
    return {
      width: Math.max(1, Math.round(sourceWidth * scale)),
      height: Math.max(1, Math.round(sourceHeight * scale)),
      resized: true,
    };
  }
  return { width: sourceWidth, height: sourceHeight, resized: false };
}

export interface TargetSizeAttempt {
  readonly quality: number;
  readonly width: number;
  readonly height: number;
}

export interface TargetSizeFitResult<T> {
  readonly result: T;
  readonly bytes: number;
  readonly quality: number;
  readonly width: number;
  readonly height: number;
  readonly resizedForCap: boolean;
  readonly overCap: boolean;
  readonly encodes: number;
}

function scaledDimensions(baseWidth: number, baseHeight: number, scale: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(baseWidth * scale)),
    height: Math.max(1, Math.round(baseHeight * scale)),
  };
}

/**
 * Fits one image under `capBytes`: finds the highest quality at the requested dimensions first,
 * and only if the quality floor still exceeds the cap does it find the largest smaller size that fits.
 * For lossless formats (`lossy === false`, i.e. PNG), shrinks dimensions directly until the file fits.
 */
export async function fitConvertTargetSize<T>({
  capBytes,
  width,
  height,
  lossy,
  encode,
}: {
  readonly capBytes: number;
  readonly width: number;
  readonly height: number;
  readonly lossy: boolean;
  readonly encode: (attempt: TargetSizeAttempt) => Promise<{ readonly bytes: number; readonly result: T }>;
}): Promise<TargetSizeFitResult<T>> {
  let encodes = 0;
  let smallest: (TargetSizeFitResult<T> & { readonly bytes: number }) | null = null;

  const tryEncode = async (quality: number, w: number, h: number): Promise<TargetSizeFitResult<T>> => {
    encodes += 1;
    const { bytes, result } = await encode({ quality, width: w, height: h });
    const entry: TargetSizeFitResult<T> = {
      result,
      bytes,
      quality,
      width: w,
      height: h,
      resizedForCap: w !== width || h !== height,
      overCap: bytes > capBytes,
      encodes,
    };
    if (!smallest || bytes < smallest.bytes) {
      smallest = entry;
    }
    return entry;
  };

  const finish = (chosen: TargetSizeFitResult<T>): TargetSizeFitResult<T> => ({
    ...chosen,
    encodes,
  });

  // Phase 1: Full requested size.
  if (lossy) {
    const topQuality = 92;
    const highAttempt = await tryEncode(topQuality, width, height);
    if (!highAttempt.overCap) return finish(highAttempt);

    const floorQuality = CONVERT_CAP_QUALITY_FLOOR;
    const floorAttempt = await tryEncode(floorQuality, width, height);
    if (!floorAttempt.overCap) {
      let best = floorAttempt;
      let low = floorQuality;
      let high = topQuality;
      while (high - low > 2 && encodes < 7) {
        const mid = Math.floor((low + high) / 2);
        const probe = await tryEncode(mid, width, height);
        if (!probe.overCap) {
          best = probe;
          low = mid;
        } else {
          high = mid;
        }
      }
      return finish(best);
    }

    // Phase 2: Quality floor at full size still exceeded cap -> shrink dimensions cleanly.
    const longEdge = Math.max(width, height);
    const minScale = Math.min(1, Math.max(0.05, CONVERT_CAP_MIN_LONG_EDGE / Math.max(1, longEdge)));
    if (minScale >= 0.99) {
      // Image is already tiny: search lower qualities down to CONVERT_MIN_QUALITY before giving up.
      const minAttempt = await tryEncode(CONVERT_MIN_QUALITY, width, height);
      if (!minAttempt.overCap) {
        let best = minAttempt;
        let low = CONVERT_MIN_QUALITY;
        let high = floorQuality;
        while (high - low > 3 && encodes < 10) {
          const mid = Math.floor((low + high) / 2);
          const probe = await tryEncode(mid, width, height);
          if (!probe.overCap) {
            best = probe;
            low = mid;
          } else {
            high = mid;
          }
        }
        return finish(best);
      }
      return finish(smallest!);
    }

    let lowScale = minScale;
    let highScale = 1;
    let bestResize: TargetSizeFitResult<T> | null = null;
    // Jump directly near the target area using sqrt(cap / bytes).
    let nextScale = Math.max(minScale, Math.min(0.92, Math.sqrt(capBytes / Math.max(1, floorAttempt.bytes)) * 0.96));

    for (let step = 0; step < 6; step += 1) {
      const dims = scaledDimensions(width, height, nextScale);
      if (dims.width === width && dims.height === height) break;
      const probe = await tryEncode(floorQuality, dims.width, dims.height);
      if (!probe.overCap) {
        bestResize = probe;
        lowScale = nextScale;
      } else {
        highScale = nextScale;
      }
      if (highScale - lowScale < 0.04) break;
      nextScale = bestResize === null
        ? Math.max(minScale, Math.min((lowScale + highScale) / 2, nextScale * Math.sqrt(capBytes / Math.max(1, probe.bytes)) * 0.95))
        : (lowScale + highScale) / 2;
    }

    if (!bestResize) {
      // Check exact minimum scale at floor quality, then minimum quality as last resort.
      const minDims = scaledDimensions(width, height, minScale);
      const atMinFloor = await tryEncode(floorQuality, minDims.width, minDims.height);
      if (!atMinFloor.overCap) {
        bestResize = atMinFloor;
      } else {
        const atMinQuality = await tryEncode(CONVERT_MIN_QUALITY, minDims.width, minDims.height);
        if (!atMinQuality.overCap) return finish(atMinQuality);
        return finish(smallest!);
      }
    }

    // Brief quality lift at the winning dimensions if there is byte headroom.
    if (bestResize.bytes < capBytes * 0.88) {
      let best = bestResize;
      let low = floorQuality;
      let high = 88;
      for (let qStep = 0; qStep < 3 && high - low > 3; qStep += 1) {
        const mid = Math.floor((low + high) / 2);
        const probe = await tryEncode(mid, bestResize.width, bestResize.height);
        if (!probe.overCap) {
          best = probe;
          low = mid;
        } else {
          high = mid;
        }
      }
      return finish(best);
    }

    return finish(bestResize);
  }

  // Lossless (PNG): full size first, then binary search scale.
  const fullAttempt = await tryEncode(100, width, height);
  if (!fullAttempt.overCap) return finish(fullAttempt);

  const longEdge = Math.max(width, height);
  const minScale = Math.min(1, Math.max(0.05, CONVERT_CAP_MIN_LONG_EDGE / Math.max(1, longEdge)));
  if (minScale >= 0.99) return finish(fullAttempt);

  let lowScale = minScale;
  let highScale = 1;
  let bestPng: TargetSizeFitResult<T> | null = null;
  let nextScale = Math.max(minScale, Math.min(0.92, Math.sqrt(capBytes / Math.max(1, fullAttempt.bytes)) * 0.94));

  for (let step = 0; step < 6; step += 1) {
    const dims = scaledDimensions(width, height, nextScale);
    if (dims.width === width && dims.height === height) break;
    const probe = await tryEncode(100, dims.width, dims.height);
    if (!probe.overCap) {
      bestPng = probe;
      lowScale = nextScale;
    } else {
      highScale = nextScale;
    }
    if (highScale - lowScale < 0.04) break;
    nextScale = bestPng === null
      ? Math.max(minScale, Math.min((lowScale + highScale) / 2, nextScale * Math.sqrt(capBytes / Math.max(1, probe.bytes)) * 0.94))
      : (lowScale + highScale) / 2;
  }

  if (!bestPng) {
    const minDims = scaledDimensions(width, height, minScale);
    const atMin = await tryEncode(100, minDims.width, minDims.height);
    if (!atMin.overCap) return finish(atMin);
    return finish(smallest!);
  }
  return finish(bestPng);
}

/** Formats "184 MB → 21 MB" with clean decimal units and no trailing ".0" on whole values. */
export function formatByteTransition(beforeBytes: number, afterBytes: number): string {
  const clean = (bytes: number) => formatExportBytes(bytes).replace(/\.0+(?=\s[KM]B$)/u, '');
  return `${clean(beforeBytes)} → ${clean(afterBytes)}`;
}

/** Formats signed percentage change such as "−89%" or "+12%", or null if before is 0. */
export function formatByteSavingsPercent(beforeBytes: number, afterBytes: number): string | null {
  if (!(beforeBytes > 0) || !Number.isFinite(afterBytes)) return null;
  const delta = Math.round(((afterBytes - beforeBytes) / beforeBytes) * 100);
  if (delta === 0) return '0%';
  return delta < 0 ? `−${Math.abs(delta)}%` : `+${delta}%`;
}

export function validateConvertSettings(settings: ConvertSettings): string | null {
  if (settings.sizeMode === 'longest-side') {
    if (!Number.isFinite(settings.longestSidePx) || settings.longestSidePx < CONVERT_MIN_LONGEST_SIDE || settings.longestSidePx > CONVERT_MAX_LONGEST_SIDE) {
      return `Enter a longest side between ${CONVERT_MIN_LONGEST_SIDE} and ${CONVERT_MAX_LONGEST_SIDE.toLocaleString('en-US')} px.`;
    }
  }
  if (settings.sizeMode === 'percent') {
    if (!Number.isFinite(settings.percent) || settings.percent < CONVERT_MIN_PERCENT || settings.percent > CONVERT_MAX_PERCENT) {
      return `Enter a percentage between ${CONVERT_MIN_PERCENT} and ${CONVERT_MAX_PERCENT}.`;
    }
  }
  if (settings.qualityMode === 'max-kb') {
    if (!Number.isFinite(settings.maxKb) || settings.maxKb < CONVERT_MIN_KB || settings.maxKb > CONVERT_MAX_KB) {
      return `Enter a size limit between ${CONVERT_MIN_KB} and ${CONVERT_MAX_KB.toLocaleString('en-US')} KB.`;
    }
  }
  return null;
}

const NAMING_ONLY_KEYS: ReadonlySet<keyof ConvertSettings> = new Set([
  'namingMode',
  'nameSuffix',
  'namePrefix',
  'startNumber',
  'combinedPdfName',
]);

/** True when every key in `patch` affects only output filenames and never changes encoded pixels. */
export function isNamingOnlySettingsPatch(patch: Partial<ConvertSettings>): boolean {
  const keys = Object.keys(patch) as Array<keyof ConvertSettings>;
  return keys.length > 0 && keys.every((key) => NAMING_ONLY_KEYS.has(key));
}

/**
 * True when two setting snapshots produce identical encoded output pixels (ignoring file-naming
 * choices and inactive sub-fields such as `longestSidePx` while `sizeMode === 'original'`).
 */
export function samePixelConvertSettings(a: ConvertSettings, b: ConvertSettings): boolean {
  if (a.format !== b.format) return false;
  if (a.format === 'pdf' && a.pdfMode !== b.pdfMode) return false;
  if (a.sizeMode !== b.sizeMode) return false;
  if (a.sizeMode === 'longest-side' && a.longestSidePx !== b.longestSidePx) return false;
  if (a.sizeMode === 'percent' && a.percent !== b.percent) return false;
  if (a.qualityMode !== b.qualityMode) return false;
  if (a.qualityMode === 'quality' && a.format !== 'png' && a.quality !== b.quality) return false;
  if (a.qualityMode === 'max-kb' && a.maxKb !== b.maxKb) return false;
  if (a.metadata !== b.metadata) return false;
  return true;
}

/**
 * Estimates the maximum per-page image stream budget so a multi-page combined PDF fits inside
 * `totalCapBytes` after PDF header, embedded sRGB profile, page dictionaries, and xref overhead.
 */
export function combinedPdfPageBudgetBytes(totalCapBytes: number, pageCount: number): number {
  const pages = Math.max(1, Math.round(pageCount));
  const fixedOverhead = 4_800;
  const perPageOverhead = 420;
  const available = totalCapBytes - fixedOverhead - pages * perPageOverhead;
  return Math.max(2_000, Math.floor(available / pages));
}
