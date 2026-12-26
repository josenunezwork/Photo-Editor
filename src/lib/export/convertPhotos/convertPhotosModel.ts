import { FILE_SIZE_QUALITY_FLOOR } from '@/lib/export/exportByteText';

export type ConvertFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'pdf';

export interface ConvertSettings {
  readonly format: ConvertFormat;
  /** One PDF with a page for each photo; otherwise a PDF each. */
  readonly onePdf: boolean;
  readonly size: 'original' | 'long-edge' | 'percent';
  readonly longEdge: number;
  readonly percent: number;
  /** 10 to 100, and never exceeded: a size limit only goes below it. */
  readonly quality: number;
  /** The most bytes a file may have. */
  readonly maxBytes: number | undefined;
  readonly keepCameraData: boolean;
  readonly names: 'original' | 'ending' | 'numbered';
  readonly ending: string;
  /** The first name of the row; its number counts up. */
  readonly numbered: string;
  readonly pdfName: string;
}

export const CONVERT_DEFAULTS: ConvertSettings = {
  format: 'jpeg', onePdf: true, size: 'original', longEdge: 2048, percent: 50, quality: 85, maxBytes: undefined,
  keepCameraData: false, names: 'original', ending: '-small', numbered: 'photo-01', pdfName: 'photos',
};

export const LONG_EDGE_RANGE = [16, 16_384] as const;

/** Whether a file of this format can hold place and camera data. */
export const carriesCameraData = (format: ConvertFormat): boolean => format !== 'avif' && format !== 'pdf';

/** What is done to a photo: everything its bytes depend on, so that a photo made under an equal plan is not made again. */
export interface ConvertPlan {
  readonly format: Exclude<ConvertFormat, 'pdf'>;
  readonly longEdge?: number;
  readonly scale?: number;
  readonly quality?: number;
  readonly maxBytes?: number;
  readonly cameraData: boolean;
  readonly aiMark: boolean;
}

/** A page of a PDF is a JPEG, so which photos share a PDF changes nothing about them, unless they share a size limit too. */
export function convertPlan(settings: ConvertSettings, photoCount: number, aiMark: boolean): ConvertPlan {
  const { format, maxBytes } = settings;
  return {
    format: format === 'pdf' ? 'jpeg' : format,
    ...(settings.size === 'long-edge' ? { longEdge: settings.longEdge } : {}),
    ...(settings.size === 'percent' ? { scale: settings.percent / 100 } : {}),
    ...(format === 'png' ? {} : { quality: settings.quality }),
    ...(maxBytes === undefined ? {} : { maxBytes: format === 'pdf' ? pdfPageLimit(maxBytes, settings.onePdf ? photoCount : 1) : maxBytes }),
    cameraData: settings.keepCameraData && carriesCameraData(format),
    aiMark,
  };
}

/** What a PDF adds to the JPEGs in it (its color profile and AI mark, then each page's own records), a little over what was measured. */
const PDF_BYTES = 4_000;
const PDF_PAGE_BYTES = 600;

export const pdfBytes = (pageBytes: number, pages: number): number => pageBytes + PDF_BYTES + pages * PDF_PAGE_BYTES;

const pdfPageLimit = (maxBytes: number, pages: number): number =>
  Math.max(1, Math.floor((maxBytes - PDF_BYTES) / Math.max(1, pages)) - PDF_PAGE_BYTES);

/** The size a photo is saved at. It never grows. */
export function convertedSize(width: number, height: number, plan: Pick<ConvertPlan, 'longEdge' | 'scale'>): { width: number; height: number } {
  const scale = Math.min(1, plan.scale ?? 1, plan.longEdge === undefined ? 1 : plan.longEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Below this no smaller size is tried: what is left would be a thumbnail. */
const SMALLEST_LONG_EDGE = 64;

export interface FittedFile<T> {
  readonly made: T;
  readonly width: number;
  readonly height: number;
  /** Larger than the limit, though it is the smallest that could be made. */
  readonly over: boolean;
}

/**
 * The best file under `maxBytes`: as asked, then at the highest lower quality that fits, and only then with fewer pixels,
 * as few as it takes. (`planBatchExportFileSize` keeps the 1000 pixels a shop asks for, and may miss its limit.)
 * `quality` is absent for a format that has none, which goes straight to fewer pixels.
 */
export async function fitUnderLimit<T extends { readonly bytes: number }>({ maxBytes, width, height, quality, encode }: {
  readonly maxBytes: number | undefined;
  readonly width: number;
  readonly height: number;
  readonly quality: number | undefined;
  readonly encode: (width: number, height: number, quality: number | undefined) => Promise<T>;
}): Promise<FittedFile<T>> {
  const asked = await encode(width, height, quality);
  if (maxBytes === undefined || asked.bytes <= maxBytes) return { made: asked, width, height, over: false };
  let made = asked;
  let least = quality;
  if (quality !== undefined && quality > FILE_SIZE_QUALITY_FLOOR) {
    least = FILE_SIZE_QUALITY_FLOOR;
    made = await encode(width, height, least);
    let low = least, high = quality, over = asked;
    // The size of a file grows about evenly on a log scale with its quality, so the next guess lands near the limit.
    for (let tries = 0; tries < 4 && high - low > 1 && made.bytes <= maxBytes * 0.96; tries += 1) {
      const along = Math.log(maxBytes / made.bytes) / Math.log(over.bytes / made.bytes);
      const middle = Math.min(high - 1, Math.max(low + 1, Math.floor(low + (high - low) * along)));
      const next = await encode(width, height, middle);
      if (next.bytes <= maxBytes) [made, low] = [next, middle];
      else [over, high] = [next, middle];
    }
  }
  let at = { width, height };
  for (let longEdge = Math.max(width, height); made.bytes > maxBytes && longEdge > SMALLEST_LONG_EDGE;) {
    longEdge = Math.max(SMALLEST_LONG_EDGE, Math.floor(longEdge * Math.min(0.95, Math.sqrt(maxBytes / made.bytes) * 0.98)));
    at = convertedSize(width, height, { longEdge });
    made = await encode(at.width, at.height, least);
  }
  return { made, ...at, over: made.bytes > maxBytes };
}
