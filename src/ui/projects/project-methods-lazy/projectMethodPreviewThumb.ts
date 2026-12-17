import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { downscaleRgba, type RgbaPixels } from './RgbaView';

const PREVIEW_EDGES = [160, 128, 96, 64, 48, 32] as const;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

/** Encodes straight-alpha preview pixels directly to PNG without a 2D canvas round-trip. */
export function rgbaPreviewDataUrl(pixels: RgbaPixels | null | undefined): string | null {
  if (!pixels || pixels.width < 1 || pixels.height < 1 || pixels.rgba.length !== pixels.width * pixels.height * 4) return null;
  // Downscale the full-resolution source at most once to the first preview edge; smaller retries
  // work from that bounded raster instead of rescanning the full-size input on every attempt.
  const base = downscaleRgba(pixels, PREVIEW_EDGES[0]);
  const baseEdge = Math.max(base.width, base.height);
  let previousWidth = 0;
  let previousHeight = 0;
  for (let index = 0; index < PREVIEW_EDGES.length; index++) {
    const edge = PREVIEW_EDGES[index]!;
    if (index > 0 && edge >= baseEdge) continue;
    const scaled = index === 0 ? base : downscaleRgba(base, edge);
    if (scaled.width === previousWidth && scaled.height === previousHeight) continue;
    previousWidth = scaled.width;
    previousHeight = scaled.height;
    const png = encodeRgba8Png({ width: scaled.width, height: scaled.height, data: scaled.rgba });
    const dataUrl = `data:image/png;base64,${bytesToBase64(png)}`;
    if (isBoundedLocalLibraryThumbnail(dataUrl)) return dataUrl;
  }
  return null;
}
