import type { PixelBuffer } from '@/tools/select/fuzzy';
import { ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { defaultFeatherRadius } from '@/ui/automation/agentRun/creative/partner/area/askAreaBrushRaster';
import { promptSegmentationClient, type PromptDownloadProgress, type PromptMode, type PromptSegmentationClient, type PromptUnavailableReason } from './promptSegmentationClient';

// Ask's Point and Brush marks on the on-device object selector (SAM 2.1 Tiny). Reached only by a dynamic import from
// the Ask mark path, so none of this ships in Ask's own chunk. Every answer that is not a mask means "use the quick
// pick"; nothing here shows an error.

/** The selector reads the photo at most this size on the long edge, and its mask comes back at the same size. */
export const ASK_OBJECT_SELECTOR_EDGE = 1024;
/** Above this many document pixels the mask is feathered at work size before it is enlarged (as the quick pick does). */
const DIRECT_FEATHER_MAX_PIXELS = 4_000_000;

export interface AskObjectSelectionOptions {
  /** Names the photo revision; the same key again reuses the encoded photo. */
  readonly sampleKey: string;
  /** The photo's merged pixels, or a reader called only when the photo is not encoded yet. */
  readonly read: PixelBuffer | (() => PixelBuffer | null);
  /**
   * Reads the photo's merged pixels at most `maxEdge` on the long edge. Called only when a zoom window is about to be
   * encoded on a photo larger than {@link ASK_OBJECT_SELECTOR_EDGE}, at most once per encoded photo, so a window holds
   * the photo's own detail rather than the work-size copy enlarged. Without it windows are cut from the work size.
   */
  readonly readAt?: (maxEdge: number) => PixelBuffer | null | Promise<PixelBuffer | null>;
  readonly docWidth: number;
  readonly docHeight: number;
  /** In document pixels. A click uses the first; a stroke its whole path. */
  readonly points: readonly { readonly x: number; readonly y: number }[];
  readonly mode: PromptMode;
  /** Aborting it (a newer mark) stops this selection; the selector stays on for the next mark. */
  readonly signal: AbortSignal;
  /** First-use download progress, with the Cancel that stops it and keeps the quick pick for the session. */
  readonly onProgress?: (progress: PromptDownloadProgress, cancel: () => void) => void;
  /** Defaults to the quick pick's feather, so both answers have the same soft edge. */
  readonly feather?: (mask: Float32Array, width: number, height: number, radiusPx: number) => Float32Array;
  readonly featherRadiusPx?: number;
  /** For tests. */
  readonly client?: Pick<PromptSegmentationClient, 'select'>;
}

export type AskObjectSelection = { readonly ok: true; readonly mask: Float32Array } | { readonly ok: false; readonly reason: PromptUnavailableReason };

let declined = false;

/** The person cancelled the first-use download: the quick pick answers until they ask for the download again. */
export function declineAskObjectSelector(): void { declined = true; }
/** They asked for the download question again. */
export function resumeAskObjectSelector(): void { declined = false; }
export function askObjectSelectorDeclined(): boolean { return declined; }
/** For tests. */
export function resetAskObjectSelectorForTests(): void { declined = false; }

/** The selector's work size for a document: the long edge at most {@link ASK_OBJECT_SELECTOR_EDGE}. */
export function askObjectSelectorWorkSize(docWidth: number, docHeight: number): { width: number; height: number } {
  const scale = Math.min(1, ASK_OBJECT_SELECTOR_EDGE / Math.max(docWidth, docHeight));
  return { width: Math.max(1, Math.round(docWidth * scale)), height: Math.max(1, Math.round(docHeight * scale)) };
}

/**
 * The object under a Point click or a Brush stroke as a feathered document-sized mask (0..1), or the reason there is
 * none (`not-allowed` when the model is not here and the person has not said yes to its download). With their yes the
 * first use downloads it (progress through `onProgress`); aborting `signal` stops it.
 */
export async function selectAskObject(options: AskObjectSelectionOptions): Promise<AskObjectSelection> {
  if (declined || options.signal.aborted) return { ok: false, reason: 'cancelled' };
  const local = new AbortController();
  const stop = () => local.abort();
  options.signal.addEventListener('abort', stop, { once: true });
  try {
    return await select(options, local);
  } finally {
    options.signal.removeEventListener('abort', stop);
  }
}

async function select(options: AskObjectSelectionOptions, local: AbortController): Promise<AskObjectSelection> {
  const { docWidth, docHeight } = options;
  const signal = local.signal;
  const cancel = () => { declined = true; local.abort(); };
  if (!(docWidth >= 1 && docHeight >= 1) || options.points.length === 0) return { ok: false, reason: 'failed' };
  const work = askObjectSelectorWorkSize(docWidth, docHeight);
  const sx = work.width / docWidth, sy = work.height / docHeight;
  const points = options.points.map(p => ({
    x: Math.min(work.width - 0.001, Math.max(0, p.x * sx)),
    y: Math.min(work.height - 0.001, Math.max(0, p.y * sy)),
  }));
  const client = options.client ?? promptSegmentationClient();
  const readAt = options.readAt;
  const larger = readAt && (work.width < docWidth || work.height < docHeight);
  const result = await client.select({
    sampleKey: options.sampleKey,
    frame: () => {
      const pixels = typeof options.read === 'function' ? options.read() : options.read;
      if (!pixels || !(pixels.width > 0 && pixels.height > 0) || pixels.data.length < pixels.width * pixels.height * 4) throw new Error('no pixels');
      return { width: pixels.width, height: pixels.height, rgba: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height * 4) };
    },
    ...(larger ? {
      source: async (maxEdge: number) => {
        if (signal.aborted) return null;
        const pixels = await readAt(maxEdge);
        if (!pixels || !(pixels.width > 0 && pixels.height > 0) || pixels.data.length < pixels.width * pixels.height * 4) return null;
        return { width: pixels.width, height: pixels.height, rgba: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height * 4) };
      },
    } : {}),
    points,
    mode: options.mode,
    output: work,
    signal,
    ...(options.onProgress ? { onProgress: (progress: PromptDownloadProgress) => options.onProgress!(progress, cancel) } : {}),
  });
  if (!result.ok) return result;
  if (signal.aborted) return { ok: false, reason: 'cancelled' };
  const { alpha, width, height } = result.value;
  if (width !== work.width || height !== work.height || alpha.length !== width * height) return { ok: false, reason: 'invalid-output' };
  const mask = await markFromOutline(options, result.value, signal);
  return signal.aborted ? { ok: false, reason: 'cancelled' } : { ok: true, mask };
}

/** A hard outline of the finder's (0 or 255 per pixel) as the document-sized mark: soft at the edge, fitted to the full-size photo. */
export async function markFromOutline(
  options: Pick<AskObjectSelectionOptions, 'docWidth' | 'docHeight' | 'read' | 'readAt' | 'feather' | 'featherRadiusPx'>,
  outline: { readonly alpha: Uint8Array; readonly width: number; readonly height: number },
  signal: AbortSignal,
): Promise<Float32Array> {
  const { docWidth, docHeight } = options, { width, height } = outline;
  const feather = options.feather ?? ((mask, w, h, featherRadiusPx) => ensureFeatheredAreaMask(mask, w, h, { featherRadiusPx }));
  const featherRadiusPx = options.featherRadiusPx ?? defaultFeatherRadius(docWidth, docHeight);
  const binary = Float32Array.from(outline.alpha, value => (value >= 128 ? 1 : 0));
  const mask = docWidth * docHeight > DIRECT_FEATHER_MAX_PIXELS
    ? enlargeMask(feather(binary, width, height, Math.max(2, Math.round((featherRadiusPx * width) / docWidth))), width, height, docWidth, docHeight)
    : feather(enlargeMask(binary, width, height, docWidth, docHeight), docWidth, docHeight, featherRadiusPx);
  return fitToPhoto(options, mask, featherRadiusPx, signal);
}

/**
 * The model's outline is coarse and its feather is centred on it, so a recolour would leave the object's own outer band
 * half in the old colour and stain the backdrop beside it. The feather band is fitted to the full-size photo
 * (objectEdgeFit.ts); without readable pixels the feathered outline is kept as it is.
 */
async function fitToPhoto(options: Pick<AskObjectSelectionOptions, 'docWidth' | 'docHeight' | 'read' | 'readAt'>, mask: Float32Array, featherRadiusPx: number, signal: AbortSignal): Promise<Float32Array> {
  const { docWidth, docHeight } = options;
  if (!mask.some(value => value > 0 && value < 1)) return mask;
  try {
    const larger = docWidth > ASK_OBJECT_SELECTOR_EDGE || docHeight > ASK_OBJECT_SELECTOR_EDGE;
    const pixels = larger
      ? (options.readAt ? await options.readAt(Math.max(docWidth, docHeight)) : null)
      : (typeof options.read === 'function' ? options.read() : options.read);
    if (signal.aborted || !pixels || pixels.width !== docWidth || pixels.height !== docHeight || pixels.data.length < docWidth * docHeight * 4) return mask;
    const { fitObjectEdgeToPhoto } = await import('@/lib/selection/objectEdgeFit');
    return signal.aborted ? mask : fitObjectEdgeToPhoto(mask, pixels, featherRadiusPx);
  } catch {
    return mask;
  }
}

export interface AskObjectRefineOptions extends Pick<AskObjectSelectionOptions, 'sampleKey' | 'readAt' | 'docWidth' | 'docHeight' | 'points' | 'signal'> {
  /** The mark on the photo now: document-sized, 0..1. */
  readonly mask: Float32Array;
  /** For tests. */
  readonly client?: Pick<PromptSegmentationClient, 'refine'>;
}

/** Below this overlap with the mark on the photo the refined outline is another thing, and the mark stays. */
const REFINED_SAME_MARK = 0.85;

/**
 * The same mark with its outline read again up close (promptSegmentationRuntime.ts refine), document-sized and soft at
 * the edge, or null to keep the mark as it is. Runs after the mark is on the photo; never downloads anything.
 */
export async function refineAskObject(options: AskObjectRefineOptions): Promise<Float32Array | null> {
  const { mask, docWidth, docHeight, signal, readAt } = options;
  if (declined || signal.aborted || mask.length !== docWidth * docHeight) return null;
  const work = askObjectSelectorWorkSize(docWidth, docHeight);
  const alpha = new Uint8Array(work.width * work.height);
  for (let y = 0; y < work.height; y += 1) {
    const row = Math.min(docHeight - 1, Math.floor(((y + 0.5) * docHeight) / work.height)) * docWidth;
    for (let x = 0; x < work.width; x += 1) {
      if (mask[row + Math.min(docWidth - 1, Math.floor(((x + 0.5) * docWidth) / work.width))]! >= 0.5) alpha[y * work.width + x] = 255;
    }
  }
  const client = options.client ?? promptSegmentationClient();
  const result = await client.refine({
    sampleKey: options.sampleKey,
    mask: { ...work, alpha },
    points: options.points.map(p => ({ x: (p.x * work.width) / docWidth, y: (p.y * work.height) / docHeight })),
    signal,
    ...(readAt && (work.width < docWidth || work.height < docHeight) ? { source: async (maxEdge: number) => {
      if (signal.aborted) return null;
      const pixels = await readAt(maxEdge);
      if (!pixels || !(pixels.width > 0 && pixels.height > 0) || pixels.data.length < pixels.width * pixels.height * 4) return null;
      return { width: pixels.width, height: pixels.height, rgba: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height * 4) };
    } } : {}),
  });
  if (!result.ok || signal.aborted) return null;
  const { value } = result;
  if (value.alpha.length !== value.width * value.height) return null;
  const refined = enlargeMask(Float32Array.from(value.alpha, v => v / 255), value.width, value.height, docWidth, docHeight);
  let both = 0, either = 0;
  for (let i = 0; i < mask.length; i += 1) {
    const a = mask[i]! >= 0.5, b = refined[i]! >= 0.5;
    if (a && b) both += 1;
    if (a || b) either += 1;
  }
  return either > 0 && both / either >= REFINED_SAME_MARK ? refined : null;
}

/**
 * Encodes the photo ahead of the first mark, only when the model is already on this device: this function never
 * starts a download. Returns whether it encoded.
 */
export async function warmAskObjectSelector(options: { sampleKey: string; read: () => PixelBuffer | null; signal: AbortSignal; client?: Pick<PromptSegmentationClient, 'isCached' | 'encode'> }): Promise<boolean> {
  if (declined || options.signal.aborted) return false;
  const client = options.client ?? promptSegmentationClient();
  if (!await client.isCached() || options.signal.aborted) return false;
  const pixels = options.read();
  if (!pixels || !(pixels.width > 0 && pixels.height > 0) || options.signal.aborted) return false;
  const encoded = await client.encode({
    sampleKey: options.sampleKey,
    frame: { width: pixels.width, height: pixels.height, rgba: new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.width * pixels.height * 4) },
    signal: options.signal,
  });
  return encoded.ok;
}

/** Bilinear enlargement with half-pixel centres (the same sampling the quick pick uses). */
export function enlargeMask(src: Float32Array, srcW: number, srcH: number, dstW: number, dstH: number): Float32Array {
  if (srcW === dstW && srcH === dstH) return src;
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW, scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const gy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(srcH - 1, y0 + 1), fy = gy - y0;
    const row0 = y0 * srcW, row1 = y1 * srcW, dstRow = y * dstW;
    for (let x = 0; x < dstW; x += 1) {
      const gx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(srcW - 1, x0 + 1);
      const v00 = src[row0 + x0]!, v01 = src[row0 + x1]!, v10 = src[row1 + x0]!, v11 = src[row1 + x1]!;
      if (v00 === 0 && v01 === 0 && v10 === 0 && v11 === 0) continue;
      const fx = gx - x0;
      const top = v00 + (v01 - v00) * fx, bottom = v10 + (v11 - v10) * fx;
      out[dstRow + x] = top + (bottom - top) * fy;
    }
  }
  return out;
}
