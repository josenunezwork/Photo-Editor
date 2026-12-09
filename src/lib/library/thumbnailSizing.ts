import type { PixelBuffer } from '@/lib/export/encode';
import { MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';
import { isLibraryThumbnailReference } from './documentThumbnailStore';

/**
 * The preview edges we try, in order, when a detailed preview cannot meet the
 * per-thumbnail cap at its usual 256px size. Keeping this finite makes capture
 * work predictable while retaining a useful visual reference whenever the
 * image can be compressed within the cap.
 */
export const LIBRARY_THUMBNAIL_CANDIDATE_EDGES = [256, 192, 160, 128, 96, 64, 48, 32] as const;

/** The longest edge an imported photo's stored thumbnail is drawn at. */
export const LIBRARY_THUMBNAIL_MAX_EDGE = LIBRARY_THUMBNAIL_CANDIDATE_EDGES[0];

/** WebP quality for stored photo thumbnails; detailed photos land near 15 KB at 256px. */
const LIBRARY_THUMBNAIL_QUALITY = 0.82;

/** Measures a data URL exactly as IndexedDB metadata validation does. */
export function libraryThumbnailByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** `true` only when the encoded data URL is safe to persist in project metadata. */
export function fitsLibraryThumbnailBudget(value: string): boolean {
  return libraryThumbnailByteLength(value) <= MAX_LIBRARY_THUMBNAIL_BYTES;
}

const LOCAL_LIBRARY_THUMBNAIL_DATA_URL = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/iu;

/**
 * `true` only for a base64 PNG, JPEG or WebP data URL, the formats the local thumbnail pipeline writes.
 * Any other scheme would make an `<img>` fetch. It does not check size: see {@link isBoundedLocalLibraryThumbnail}.
 */
export function isLocalLibraryImageDataUrl(value: string): boolean {
  return LOCAL_LIBRARY_THUMBNAIL_DATA_URL.test(value);
}

/**
 * Returns a thumbnail only when it is safe to use as a local Library image
 * source. Library metadata is persistent and can be imported, so callers must
 * not rely on its size cap alone: arbitrary URL schemes would otherwise cause
 * a browser fetch when assigned to an `<img>`.
 *
 * This deliberately permits only the image formats produced by the local
 * thumbnail pipeline and measures its cap in UTF-8 bytes, matching persistence
 * validation in `libraryDb`.
 */
export function isBoundedLocalLibraryThumbnail(value: unknown): value is string {
  return typeof value === 'string'
    && fitsLibraryThumbnailBudget(value)
    && isLocalLibraryImageDataUrl(value);
}

/**
 * Whether a ref has a thumbnail to show: inline bytes, or the reference a
 * project read gives for a thumbnail kept in its own store. A reference is
 * not an image source; screens load it through `libraryThumbnailUrls`.
 */
export function hasLibraryThumbnail(value: unknown): value is string {
  return isBoundedLocalLibraryThumbnail(value) || isLibraryThumbnailReference(value);
}

/**
 * Produces the first bounded thumbnail from the shared descending edge policy.
 * Any unavailable or failed rendering attempt is treated as unusable; callers
 * therefore fail closed to `null` rather than retaining an oversized preview.
 */
export function firstFittingLibraryThumbnail(
  renderAtEdge: (maxEdge: number) => string | null,
): string | null {
  for (const maxEdge of LIBRARY_THUMBNAIL_CANDIDATE_EDGES) {
    try {
      const candidate = renderAtEdge(maxEdge);
      if (candidate && fitsLibraryThumbnailBudget(candidate)) {
        return candidate;
      }
    } catch {
      // A later, smaller render can still be available. If none is, return null.
    }
  }

  return null;
}

/**
 * Encodes a stored photo thumbnail: WebP where the browser can write it, else
 * JPEG for an opaque image and PNG only when transparency must survive. WebP is
 * a fraction of the PNG size for photographs, which is what keeps thousands of
 * thumbnails in a project affordable.
 */
function encodeLibraryThumbnailCanvas(canvas: HTMLCanvasElement, opaque: boolean): string {
  const webp = canvas.toDataURL('image/webp', LIBRARY_THUMBNAIL_QUALITY);
  if (webp.startsWith('data:image/webp;')) return webp;
  return opaque ? canvas.toDataURL('image/jpeg', LIBRARY_THUMBNAIL_QUALITY) : canvas.toDataURL('image/png');
}

function isOpaque(pixels: PixelBuffer): boolean {
  for (let index = 3; index < pixels.data.length; index += 4) {
    if (pixels.data[index] !== 255) return false;
  }
  return true;
}

/**
 * The pixels as the clamped view `ImageData` takes. `putImageData` only reads them, so a view over a
 * plain ArrayBuffer is used as it is; a full-size composite is otherwise copied once just to be drawn.
 */
function clampedView(data: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  return data.buffer instanceof ArrayBuffer
    ? new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8ClampedArray(data);
}

/**
 * Downscales straight-alpha preview pixels through the bounded edge policy.
 * Degrades to `null` in DOM-less environments or when every candidate exceeds
 * `MAX_LIBRARY_THUMBNAIL_BYTES`.
 */
export function pixelsToLibraryThumbnail(pixels: PixelBuffer | null): string | null {
  if (!pixels || typeof document === 'undefined' || typeof ImageData === 'undefined') {
    return null;
  }

  const source = document.createElement('canvas');
  source.width = pixels.width;
  source.height = pixels.height;
  const sourceContext = source.getContext('2d');

  if (!sourceContext) {
    return null;
  }

  sourceContext.putImageData(new ImageData(clampedView(pixels.data), pixels.width, pixels.height), 0, 0);
  const opaque = isOpaque(pixels);

  let previousWidth = 0;
  return firstFittingLibraryThumbnail((maxEdge) => {
    const scale = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
    const width = Math.max(1, Math.round(pixels.width * scale));
    const height = Math.max(1, Math.round(pixels.height * scale));
    // A source smaller than several edges would otherwise be encoded at the same size again.
    if (width === previousWidth) return null;
    previousWidth = width;
    const scaled = document.createElement('canvas');
    scaled.width = width;
    scaled.height = height;
    const scaledContext = scaled.getContext('2d');

    if (!scaledContext) {
      return null;
    }

    scaledContext.imageSmoothingQuality = 'high';
    scaledContext.drawImage(source, 0, 0, width, height);
    return encodeLibraryThumbnailCanvas(scaled, opaque);
  });
}

/**
 * Captures the compositor once, then makes smaller local derivatives (WebP,
 * else PNG) only if that capture (192px from the editor's save paths) cannot
 * fit. The source never leaves the browser;
 * this is intentionally separate from the WebGL capture to avoid re-rendering
 * the document for every fallback edge.
 */
export async function captureFittingLibraryThumbnail(
  capture: () => Promise<string | null>,
): Promise<string | null> {
  let source: string | null;
  try {
    source = await capture();
  } catch {
    return null;
  }

  if (!source) {
    return null;
  }

  if (fitsLibraryThumbnailBudget(source)) {
    return source;
  }

  const bitmap = await decodeThumbnailDataUrl(source);
  if (!bitmap) {
    return null;
  }

  try {
    return await captureSmallerLibraryThumbnail(bitmap);
  } finally {
    bitmap.close?.();
  }
}

async function decodeThumbnailDataUrl(dataUrl: string): Promise<ImageBitmap | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return null;
  }

  try {
    return await createImageBitmap(blobFromThumbnailDataUrl(dataUrl));
  } catch {
    return null;
  }
}

// The shipped CSP is `connect-src 'self'` (STANDALONE_CONNECT_SOURCES in
// src/lib/security/cspPolicy.ts), and connect-src governs fetch() of a `data:`
// URL too. Fetching our own thumbnail therefore threw in every built artifact
// and the caller's `catch { return null; }` swallowed it, so downsizing
// silently never ran. Decode in-document instead; a malformed URL still lands
// in the same fail-closed `return null`.
function blobFromThumbnailDataUrl(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex < 0) {
    throw new Error('Library thumbnail data URL could not be decoded.');
  }
  const header = dataUrl.slice(0, commaIndex);
  if (!header.includes(';base64')) {
    throw new Error('Library thumbnail data URL could not be decoded.');
  }
  const mimeType = header.slice('data:'.length, header.indexOf(';')) || 'image/png';
  const binary = atob(dataUrl.slice(commaIndex + 1).replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType });
}

function encodeFittedThumbnailCanvas(canvas: HTMLCanvasElement): string | null {
  for (const quality of [0.9, 0.8, 0.65]) {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp;') && isBoundedLocalLibraryThumbnail(webp)) {
      return webp;
    }
  }
  const png = canvas.toDataURL('image/png');
  return png && isBoundedLocalLibraryThumbnail(png) ? png : null;
}

async function captureSmallerLibraryThumbnail(bitmap: ImageBitmap): Promise<string | null> {
  try {
    const full = document.createElement('canvas');
    full.width = Math.max(1, bitmap.width);
    full.height = Math.max(1, bitmap.height);
    const fullContext = full.getContext('2d');
    if (fullContext) {
      fullContext.drawImage(bitmap, 0, 0, full.width, full.height);
      const webpAtCapturedSize = encodeFittedThumbnailCanvas(full);
      if (webpAtCapturedSize) {
        return webpAtCapturedSize;
      }
    }
  } catch {
    // Fall back to the descending edge ladder below when full-size encoding is unavailable.
  }

  const sourceEdge = Math.max(bitmap.width, bitmap.height);
  for (const maxEdge of LIBRARY_THUMBNAIL_CANDIDATE_EDGES) {
    if (maxEdge >= sourceEdge) {
      continue;
    }

    try {
      const scale = maxEdge / sourceEdge;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        continue;
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const candidate = encodeFittedThumbnailCanvas(canvas);
      if (candidate) {
        return candidate;
      }
    } catch {
      // A smaller derivative can still be available. If none is, return null.
    }
  }

  return null;
}
