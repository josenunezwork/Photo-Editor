/**
 * Pure multi-page print-shop PDF assembly for calendar pages with real bleed
 * pixels, MediaBox/BleedBox/TrimBox/ArtBox, hairline crop marks, and sRGB ICC profile.
 */

import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import { encodePdfPages, type PdfImage } from '@/lib/export/pdf';
import { pdfProductionGeometryV1 } from '@/lib/export/pdfProduction';
import { srgbIccProfile } from '@/lib/export/srgbProfile';

import { normalizePageToTrimSize } from './calendarComposite';
import { bleedMmToPixels } from './calendarPaper';
import { addBleedToPixelBufferAsync } from './calendarWorkerClient';

export interface CalendarPdfProgress {
  readonly completed: number;
  readonly total: number;
  readonly label: string;
}

export interface CalendarPdfExportOptions {
  readonly bleedMm: number;
  readonly cropMarks: boolean;
  readonly jpegQuality?: number;
  /** Target uniform print trim size when normalizing a cropped/resized page. */
  readonly targetWidth?: number;
  readonly targetHeight?: number;
  readonly paperColor?: string;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function browserHasCanvasJpegEncoder(): boolean {
  if (typeof OffscreenCanvas === 'function') {
    try {
      const probe = new OffscreenCanvas(1, 1);
      if (probe.getContext('2d') !== null && typeof probe.convertToBlob === 'function') return true;
    } catch {
      // Fall through to HTMLCanvasElement probe.
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      return canvas.getContext('2d') !== null && typeof canvas.toBlob === 'function';
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Encodes one or more rendered calendar pages into a print-shop PDF with real
 * bleed pixels, production page boxes, hairline crop & score marks strictly
 * outside `BleedBox`, and an sRGB ICC profile.
 */
export async function buildCalendarPrintPdfBytes(params: {
  readonly pages: readonly { readonly dpi: number; readonly pixels: PixelBuffer; readonly foldLineY?: number }[];
  readonly options: CalendarPdfExportOptions;
  readonly onProgress?: (progress: CalendarPdfProgress) => void;
  readonly signal?: AbortSignal;
}): Promise<Uint8Array> {
  const { pages, options, onProgress, signal } = params;
  if (pages.length === 0) throw new Error('Calendar has no pages to export.');

  const dpi = pages[0]!.dpi;
  const trimW = options.targetWidth ?? pages[0]!.pixels.width;
  const trimH = options.targetHeight ?? pages[0]!.pixels.height;
  const bleedPx = bleedMmToPixels(options.bleedMm, dpi);
  const mediaW = trimW + bleedPx * 2;
  const mediaH = trimH + bleedPx * 2;
  const foldLineY = pages.every((p) => p.foldLineY !== undefined && p.foldLineY === pages[0]!.foldLineY)
    ? pages[0]!.foldLineY
    : undefined;
  const production = pdfProductionGeometryV1({
    mediaWidthPx: mediaW,
    mediaHeightPx: mediaH,
    bleedPx,
    dpi,
    cropMarks: options.cropMarks,
    ...(foldLineY !== undefined && foldLineY > 0 && foldLineY < trimH ? { foldLineY } : {}),
  });

  const pdfImages: PdfImage[] = [];
  const quality = options.jpegQuality ?? 0.94;
  const paperColor = options.paperColor ?? '#ffffff';
  const canEncodeJpeg = browserHasCanvasJpegEncoder();

  for (let i = 0; i < pages.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const page = pages[i]!;
    onProgress?.({ completed: i, total: pages.length, label: `Preparing page ${(i + 1).toString()} of ${pages.length.toString()}` });

    const normalized = normalizePageToTrimSize(page.pixels, trimW, trimH, paperColor);
    const withBleed = await addBleedToPixelBufferAsync(normalized, bleedPx, signal);

    if (!canEncodeJpeg) {
      pdfImages.push({ kind: 'rgba', pixels: withBleed });
      continue;
    }

    try {
      const jpegBlob = await encodePixelsToBlob(withBleed, {
        format: 'jpeg',
        quality,
        resolution: dpi,
      }, false, signal);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      pdfImages.push({
        kind: 'jpeg',
        data: jpegBytes,
        width: withBleed.width,
        height: withBleed.height,
      });
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      throw error instanceof Error ? error : new Error('Failed to encode calendar page for PDF export.');
    }
  }

  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  onProgress?.({ completed: pages.length, total: pages.length, label: 'Writing PDF' });

  return encodePdfPages(pdfImages, {
    colorProfile: srgbIccProfile(),
    production,
  });
}
