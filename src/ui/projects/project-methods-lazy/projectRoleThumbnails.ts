import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';
import { downscaleRgba, type RgbaPixels } from './RgbaView';

const ROLE_THUMBNAIL_MAX_EDGE = 160;
const ROLE_THUMBNAIL_WEBP_QUALITY = 0.85;

export const ROLE_LIST_WINDOW_THRESHOLD = 48;
export const ROLE_LIST_OVERSCAN_ROWS = 2;

export type RoleThumbnailPixels = Readonly<{
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}>;

function toRgbaPixels(pixels: RoleThumbnailPixels | null | undefined): RgbaPixels | null {
  if (!pixels || pixels.width < 1 || pixels.height < 1 || pixels.data.length !== pixels.width * pixels.height * 4) {
    return null;
  }
  const rgba = pixels.data instanceof Uint8Array
    ? pixels.data
    : new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  return { width: pixels.width, height: pixels.height, rgba };
}

/** True when the browser can encode WebP thumbnails via `OffscreenCanvas.convertToBlob` into object URLs. */
export function canEncodeRoleThumbnailOffscreen(): boolean {
  return typeof OffscreenCanvas === 'function'
    && typeof ImageData === 'function'
    && typeof URL !== 'undefined'
    && typeof URL.createObjectURL === 'function';
}

/** Downscales once to <=160 px so the caller can release full-resolution batch pixels immediately. */
export function downscaleRoleThumbnail(pixels: RoleThumbnailPixels | null | undefined): RgbaPixels | null {
  const normalized = toRgbaPixels(pixels);
  if (!normalized) return null;
  return downscaleRgba(normalized, ROLE_THUMBNAIL_MAX_EDGE);
}

/** Synchronous PNG data-URL fallback used when `OffscreenCanvas` is unavailable (e.g. jsdom tests). */
export function encodeRoleThumbnailSyncFallback(pixels: RoleThumbnailPixels | null | undefined): string | null {
  const normalized = toRgbaPixels(pixels);
  return normalized ? rgbaPreviewDataUrl(normalized) : null;
}

/**
 * Encodes an already-downscaled <=160 px raster via `OffscreenCanvas.convertToBlob({ type: 'image/webp' })`
 * and `URL.createObjectURL`, keeping PNG deflate and base64 off the main thread. Falls back to
 * `rgbaPreviewDataUrl` whenever `OffscreenCanvas` or WebP blob encoding is unavailable.
 */
export async function encodeDownscaledRoleThumbnail(scaled: RgbaPixels | null): Promise<string | null> {
  if (!scaled) return null;
  if (!canEncodeRoleThumbnailOffscreen()) return rgbaPreviewDataUrl(scaled);
  const canvas = new OffscreenCanvas(scaled.width, scaled.height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.convertToBlob !== 'function') return rgbaPreviewDataUrl(scaled);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(scaled.rgba), scaled.width, scaled.height), 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: ROLE_THUMBNAIL_WEBP_QUALITY });
    return URL.createObjectURL(blob);
  } catch {
    return rgbaPreviewDataUrl(scaled);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Encodes a role-method or recorded-run preview thumbnail asynchronously off the main thread when available. */
export async function encodeRoleThumbnail(pixels: RoleThumbnailPixels | null | undefined): Promise<string | null> {
  return encodeDownscaledRoleThumbnail(downscaleRoleThumbnail(pixels));
}

function revokeBlobUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

export interface RoleThumbnailPool {
  /** Monotonic generation incremented on `revokeAll()`; stale async encodes compare against it. */
  generation(): number;
  /** Tracks a `blob:` URL; revokes and drops it immediately if `expectedGeneration` is already stale. */
  track(url: string | null, expectedGeneration?: number): string | null;
  /** Revokes one previously tracked `blob:` URL (no-op for data URLs or null). */
  revoke(url: string | null | undefined): void;
  /** Revokes every tracked `blob:` URL and invalidates in-flight encodes from earlier generations. */
  revokeAll(): void;
  /** Number of live tracked `blob:` URLs. */
  size(): number;
}

/** Owns `blob:` object URLs created for a run or sample list so reruns and unmounts never leak them. */
export function createRoleThumbnailPool(): RoleThumbnailPool {
  const urls = new Set<string>();
  let gen = 0;
  return {
    generation: () => gen,
    track(url, expectedGeneration) {
      if (!url) return null;
      if (expectedGeneration !== undefined && expectedGeneration !== gen) {
        revokeBlobUrl(url);
        return null;
      }
      if (url.startsWith('blob:')) urls.add(url);
      return url;
    },
    revoke(url) {
      if (!url || !url.startsWith('blob:')) return;
      urls.delete(url);
      revokeBlobUrl(url);
    },
    revokeAll() {
      gen += 1;
      for (const url of urls) revokeBlobUrl(url);
      urls.clear();
    },
    size: () => urls.size,
  };
}

export interface RoleWindowSlice {
  readonly windowed: boolean;
  readonly start: number;
  readonly end: number;
  readonly topSpacerPx: number;
  readonly bottomSpacerPx: number;
  readonly columns: number;
}

export interface RoleWindowParams {
  readonly count: number;
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly viewportWidth: number;
  readonly rowHeightPx: number;
  readonly rowGapPx?: number;
  readonly minColWidthPx?: number;
  readonly colGapPx?: number;
  readonly overscanRows?: number;
  readonly threshold?: number;
}

/**
 * Computes the visible item slice for a large `ProjectRoleMethods` list or auto-fill grid.
 * Keeps full rendering for small lists (`<= 48`) and zero-height environments (jsdom tests).
 */
export function computeRoleWindowSlice({
  count,
  scrollTop,
  viewportHeight,
  viewportWidth,
  rowHeightPx,
  rowGapPx = 0,
  minColWidthPx,
  colGapPx = 0,
  overscanRows = ROLE_LIST_OVERSCAN_ROWS,
  threshold = ROLE_LIST_WINDOW_THRESHOLD,
}: RoleWindowParams): RoleWindowSlice {
  if (count <= threshold || viewportHeight <= 0) {
    return { windowed: false, start: 0, end: count, topSpacerPx: 0, bottomSpacerPx: 0, columns: 1 };
  }
  const columns = minColWidthPx && minColWidthPx > 0 && viewportWidth > 0
    ? Math.max(1, Math.floor((viewportWidth + colGapPx) / (minColWidthPx + colGapPx)))
    : 1;
  const totalRows = Math.ceil(count / columns);
  const stride = Math.max(1, rowHeightPx + rowGapPx);
  const clampedScroll = Math.max(0, scrollTop);
  const firstRow = Math.max(0, Math.floor(clampedScroll / stride) - overscanRows);
  const lastRow = Math.min(totalRows - 1, Math.ceil((clampedScroll + viewportHeight) / stride) + overscanRows);
  const start = firstRow * columns;
  const end = Math.min(count, (lastRow + 1) * columns);
  const topSpacerPx = firstRow * stride;
  const bottomSpacerPx = Math.max(0, (totalRows - 1 - lastRow) * stride);
  return { windowed: true, start, end, topSpacerPx, bottomSpacerPx, columns };
}

type ResizeHandler = () => void;
let sharedResizeObserver: ResizeObserver | null = null;
const resizeCallbacks = new WeakMap<Element, ResizeHandler>();

/** Subscribes a scroll container to one module-shared `ResizeObserver` so windowing never multiplies observers. */
export function observeRoleScrollContainer(element: Element, onResize: ResizeHandler): () => void {
  if (typeof ResizeObserver !== 'function') return () => undefined;
  sharedResizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) resizeCallbacks.get(entry.target)?.();
  });
  resizeCallbacks.set(element, onResize);
  sharedResizeObserver.observe(element);
  return () => {
    resizeCallbacks.delete(element);
    sharedResizeObserver?.unobserve(element);
  };
}
