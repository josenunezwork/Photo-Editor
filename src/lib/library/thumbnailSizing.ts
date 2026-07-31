import { MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';

/**
 * The preview edges we try, in order, when a detailed PNG cannot meet the
 * library metadata budget at its usual 192px size. Keeping this finite makes
 * capture work predictable while retaining a useful visual reference whenever
 * the image can be compressed within the cap.
 */
export const LIBRARY_THUMBNAIL_CANDIDATE_EDGES = [192, 160, 128, 96, 64, 48, 32] as const;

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
    && LOCAL_LIBRARY_THUMBNAIL_DATA_URL.test(value);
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
 * Captures the compositor once, then makes smaller local PNG derivatives only
 * if that usual 192px capture cannot fit. The source never leaves the browser;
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
    const response = await fetch(dataUrl);
    if (!response.ok) {
      return null;
    }
    return await createImageBitmap(await response.blob());
  } catch {
    return null;
  }
}

async function captureSmallerLibraryThumbnail(bitmap: ImageBitmap): Promise<string | null> {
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
      const candidate = canvas.toDataURL('image/png');
      if (candidate && fitsLibraryThumbnailBudget(candidate)) {
        return candidate;
      }
    } catch {
      // A smaller derivative can still be available. If none is, return null.
    }
  }

  return null;
}
