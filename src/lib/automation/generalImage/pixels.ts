import { generalImageBase64Alphabet } from './base64Shape';
import { knownPixelStringPreview, knownValidPixelStringLength, rememberPixelStringPreview, rememberValidPixelString } from './pixelStringCache';
import { encodeRgba8Png, encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { dimensionText } from '@/lib/shell/copyFormat';
import { measureGeneralImageDetailRetention } from './detailRetention';
import { GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE, GENERAL_IMAGE_PREVIEW_EDGE, GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImageInspectionZoom, type GeneralImageMeasurement, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageVerifiedFacts } from './types';

/** Model-bound previews use the fast PNG path (level-1 deflate): decoded pixels are identical, only the data URL bytes differ.
 * Kept and exported PNGs keep `encodeRgba8Png`; see `encodeGeneralImagePng`. */
const encodeGeneralImagePreviewPng = encodeRgba8PngFastBytes;

const ASYNC_PIXEL_YIELD_BYTES = 262_144;
const ASYNC_SLICE_BUDGET_MS = 6;

export function yieldPixelSlice(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
}

export function generalImageByteLength(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
  return width * height * 4;
}

/** Native base64 (ES2026) is about 150x faster on a full frame; ES2022 typings need the feature detect. */
type NativeBase64 = { fromBase64?: (value: string, options: { lastChunkHandling: 'strict' }) => Uint8Array };
const nativeFromBase64 = () => (Uint8Array as unknown as NativeBase64).fromBase64;

export function bytesToBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === 'function') return native.call(bytes);
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(parts.join(''));
}

/**
 * Validates canonical RFC 4648 base64 for an exact byte length without allocating or decoding `expectedLength` bytes.
 * Checks padded length, exact padding count, zero unused pad bits in the final data quantum, and strict base64 alphabet.
 */
export function isValidGeneralImageBase64(value: string, expectedLength: number): boolean {
  if (
    !Number.isSafeInteger(expectedLength)
    || expectedLength < 1
    || expectedLength > GENERAL_IMAGE_LIMITS.maxPixels * 4
    || typeof value !== 'string'
    || value.length !== Math.ceil(expectedLength / 3) * 4
  ) {
    return false;
  }
  if (knownValidPixelStringLength(value) === expectedLength) return true;
  const remainder = expectedLength % 3;
  if (remainder === 0) {
    if (value.endsWith('=')) return false;
  } else if (remainder === 1) {
    if (!value.endsWith('==') || !'AQgw'.includes(value[value.length - 3]!)) return false;
  } else if (!value.endsWith('=') || value.endsWith('==') || !'AEIMQUYcgkosw048'.includes(value[value.length - 2]!)) {
    return false;
  }
  if (!generalImageBase64Alphabet(value)) return false;
  rememberValidBase64(value, expectedLength);
  return true;
}

export function isValidGeneralImagePixels(pixels: GeneralImagePixels): boolean {
  const length = generalImageByteLength(pixels.width, pixels.height);
  return length !== null && isValidGeneralImageBase64(pixels.rgbaBase64, length);
}

export function decodeGeneralImageBytes(value: string, expectedLength: number): Uint8Array | null {
  if (!isValidGeneralImageBase64(value, expectedLength)) return null;
  try {
    const fromBase64 = nativeFromBase64();
    if (typeof fromBase64 === 'function') {
      const bytes = fromBase64.call(Uint8Array, value, { lastChunkHandling: 'strict' });
      if (bytes.length !== expectedLength) return null;
      return bytes;
    }
    const binary = atob(value);
    if (binary.length !== expectedLength) return null;
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch { return null; }
}

/** Canonical immutable strings can skip the alphabet scan; decoded arrays are always fresh and caller-owned. */
function rememberValidBase64(value: string, length: number): void {
  rememberValidPixelString(value, length);
}

export function decodeGeneralImagePixels(pixels: GeneralImagePixels): Uint8Array | null {
  const length = generalImageByteLength(pixels.width, pixels.height);
  return length === null ? null : decodeGeneralImageBytes(pixels.rgbaBase64, length);
}

export function encodeGeneralImagePixels(width: number, height: number, rgba: Uint8Array): GeneralImagePixels | null {
  if (generalImageByteLength(width, height) !== rgba.length) return null;
  return { width, height, rgbaBase64: bytesToBase64(rgba) };
}

/** Sparse overlays retain only opaque changed pixels, so transparent output cannot replace source color. */
export function deriveGeneralImageOverlay(source: GeneralImagePixels, candidate: GeneralImagePixels): GeneralImagePixels | null {
  if (source.width !== candidate.width || source.height !== candidate.height) return null;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate);
  if (!before || !after) return null;
  const overlay = new Uint8Array(before.length);
  for (let offset = 0; offset < before.length; offset += 4) {
    const changed = before[offset] !== after[offset] || before[offset + 1] !== after[offset + 1] || before[offset + 2] !== after[offset + 2] || before[offset + 3] !== after[offset + 3];
    if (!changed) continue;
    if (after[offset + 3] !== 255) return null;
    overlay[offset] = after[offset]!;
    overlay[offset + 1] = after[offset + 1]!;
    overlay[offset + 2] = after[offset + 2]!;
    overlay[offset + 3] = 255;
  }
  return encodeGeneralImagePixels(source.width, source.height, overlay);
}

/** Marks every byte-level candidate change without modifying either review image. */
export function deriveGeneralImageChangeOverlay(source: GeneralImagePixels, candidate: GeneralImagePixels, rgba: readonly [number, number, number, number]): GeneralImagePixels | null {
  if (source.width !== candidate.width || source.height !== candidate.height || rgba.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255)) return null;
  const before = decodeGeneralImagePixels(source); const after = decodeGeneralImagePixels(candidate);
  if (!before || !after) return null;
  const overlay = new Uint8Array(before.length);
  for (let offset = 0; offset < before.length; offset += 4) {
    if (before[offset] === after[offset] && before[offset + 1] === after[offset + 1] && before[offset + 2] === after[offset + 2] && before[offset + 3] === after[offset + 3]) continue;
    overlay.set(rgba, offset);
  }
  return encodeGeneralImagePixels(source.width, source.height, overlay);
}

/** Highlights transparent mask pixels, whose source bytes are protected from edits. */
export function deriveGeneralImageProtectedOverlay(mask: GeneralImagePixels, rgba: readonly [number, number, number, number]): GeneralImagePixels | null {
  if (rgba.some(channel => !Number.isInteger(channel) || channel < 0 || channel > 255)) return null;
  const support = decodeGeneralImagePixels(mask);
  if (!support) return null;
  const overlay = new Uint8Array(support.length);
  for (let offset = 0; offset < support.length; offset += 4) if (support[offset + 3] === 0) overlay.set(rgba, offset);
  return encodeGeneralImagePixels(mask.width, mask.height, overlay);
}

/** Keep callers use this before publication so an unchanged candidate cannot mint empty history. */
export function countGeneralImageChangedPixels(source: GeneralImagePixels, candidate: GeneralImagePixels): number | null {
  if (source.width !== candidate.width || source.height !== candidate.height) return null;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate);
  if (!before || !after) return null;
  let changed = 0;
  for (let offset = 0; offset < before.length; offset += 4) {
    if (before[offset] !== after[offset] || before[offset + 1] !== after[offset + 1] || before[offset + 2] !== after[offset + 2] || before[offset + 3] !== after[offset + 3]) changed += 1;
  }
  return changed;
}

export interface PreparedGeneralImageKeep {
  readonly changedPixels: number;
  readonly candidateBytes: Uint8Array;
  readonly overlay: GeneralImagePixels | null;
}

/** Single-pass decode, change count, and sparse overlay builder for small frames. */
export function prepareGeneralImageKeep(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  skipOverlayWhenUnchanged = true,
): PreparedGeneralImageKeep | null {
  if (source.width !== candidate.width || source.height !== candidate.height) return null;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate);
  if (!before || !after) return null;
  const overlayBytes = new Uint8Array(before.length);
  let changedPixels = 0;
  let allChangedOpaque = true;
  for (let offset = 0; offset < before.length; offset += 4) {
    const changed = before[offset] !== after[offset]
      || before[offset + 1] !== after[offset + 1]
      || before[offset + 2] !== after[offset + 2]
      || before[offset + 3] !== after[offset + 3];
    if (!changed) continue;
    changedPixels += 1;
    if (!allChangedOpaque) continue;
    if (after[offset + 3] !== 255) {
      allChangedOpaque = false;
      continue;
    }
    overlayBytes[offset] = after[offset]!;
    overlayBytes[offset + 1] = after[offset + 1]!;
    overlayBytes[offset + 2] = after[offset + 2]!;
    overlayBytes[offset + 3] = 255;
  }
  const overlay = allChangedOpaque && (changedPixels > 0 || !skipOverlayWhenUnchanged)
    ? encodeGeneralImagePixels(source.width, source.height, overlayBytes)
    : null;
  return Object.freeze({ changedPixels, candidateBytes: after, overlay });
}

/**
 * Decodes source and candidate once in yielded slices so multi-megapixel Keep preflight
 * never stacks base64 decoding, change counting, hashing, and overlay generation into one long task.
 */
export async function prepareGeneralImageKeepAsync(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  signal?: AbortSignal,
  skipOverlayWhenUnchanged = true,
): Promise<PreparedGeneralImageKeep | null> {
  if (signal?.aborted || source.width !== candidate.width || source.height !== candidate.height) return null;
  const byteLength = generalImageByteLength(source.width, source.height);
  if (byteLength === null) return null;
  if (byteLength <= ASYNC_PIXEL_YIELD_BYTES) {
    return prepareGeneralImageKeep(source, candidate, skipOverlayWhenUnchanged);
  }
  const forceStageYield = byteLength >= 1_048_576;
  let sliceStart = performance.now();
  const before = decodeGeneralImageBytes(source.rgbaBase64, byteLength);
  if (!before || signal?.aborted) return null;
  if (forceStageYield || performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
    await yieldPixelSlice();
    if (signal?.aborted) return null;
    sliceStart = performance.now();
  }
  const after = decodeGeneralImageBytes(candidate.rgbaBase64, byteLength);
  if (!after || signal?.aborted) return null;
  if (forceStageYield || performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
    await yieldPixelSlice();
    if (signal?.aborted) return null;
    sliceStart = performance.now();
  }
  const overlayBytes = new Uint8Array(byteLength);
  let changedPixels = 0;
  let allChangedOpaque = true;
  const chunkBytes = 1_048_576;
  for (let start = 0; start < byteLength; start += chunkBytes) {
    const end = Math.min(byteLength, start + chunkBytes);
    for (let offset = start; offset < end; offset += 4) {
      const changed = before[offset] !== after[offset]
        || before[offset + 1] !== after[offset + 1]
        || before[offset + 2] !== after[offset + 2]
        || before[offset + 3] !== after[offset + 3];
      if (!changed) continue;
      changedPixels += 1;
      if (!allChangedOpaque) continue;
      if (after[offset + 3] !== 255) {
        allChangedOpaque = false;
        continue;
      }
      overlayBytes[offset] = after[offset]!;
      overlayBytes[offset + 1] = after[offset + 1]!;
      overlayBytes[offset + 2] = after[offset + 2]!;
      overlayBytes[offset + 3] = 255;
    }
    if (end < byteLength && performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
      await yieldPixelSlice();
      if (signal?.aborted) return null;
      sliceStart = performance.now();
    }
  }
  if (!allChangedOpaque || (changedPixels === 0 && skipOverlayWhenUnchanged)) {
    return Object.freeze({ changedPixels, candidateBytes: after, overlay: null });
  }
  if (forceStageYield || performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
    await yieldPixelSlice();
    if (signal?.aborted) return null;
  }
  const overlay = encodeGeneralImagePixels(source.width, source.height, overlayBytes);
  return Object.freeze({ changedPixels, candidateBytes: after, overlay });
}

export function seedQuickGeneralImagePreviewUrl(width: number, height: number, rgbaBase64: string, dataUrl: string): void {
  rememberPixelStringPreview(rgbaBase64, { width, height, dataUrl });
}

export function getQuickGeneralImagePreviewUrl(pixels: GeneralImagePixels): string | null {
  const hit = knownPixelStringPreview(pixels.rgbaBase64);
  return hit && hit.width === pixels.width && hit.height === pixels.height ? hit.dataUrl : null;
}

/** One preview per live pixel object; exact source fields prevent reuse after caller mutation. */
type PreviewMemo = Readonly<{
  sourceWidth: number; sourceHeight: number; rgbaBase64: string;
  width: number; height: number; dataUrl: string;
}>;
const previewMemo = new WeakMap<GeneralImagePixels, PreviewMemo>();
const criticOverviewMemo = new WeakMap<GeneralImagePixels, PreviewMemo>();

export function seedGeneralImagePreviewMemo(
  pixels: GeneralImagePixels,
  preview: Readonly<{ width: number; height: number; dataUrl: string }>,
): void {
  previewMemo.set(pixels, {
    sourceWidth: pixels.width,
    sourceHeight: pixels.height,
    rgbaBase64: pixels.rgbaBase64,
    width: preview.width,
    height: preview.height,
    dataUrl: preview.dataUrl,
  });
}

export function copyGeneralImagePreviewMemo(from: GeneralImagePixels, to: GeneralImagePixels): void {
  const cached = previewMemo.get(from);
  if (cached && cached.sourceWidth === to.width && cached.sourceHeight === to.height && cached.rgbaBase64 === to.rgbaBase64) {
    previewMemo.set(to, cached);
  }
}

export function renderGeneralImagePreviewFromBytes(
  sourceWidth: number,
  sourceHeight: number,
  bytes: Uint8Array,
  assetId: string,
  role: GeneralImagePreview['role'],
  maxEdge = GENERAL_IMAGE_PREVIEW_EDGE,
): GeneralImagePreview {
  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  let data = bytes;
  if (width !== sourceWidth || height !== sourceHeight) {
    data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const srcY = Math.min(sourceHeight - 1, Math.floor(y / scale)) * sourceWidth;
      const dstRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const source = (srcY + Math.min(sourceWidth - 1, Math.floor(x / scale))) * 4;
        const dst = (dstRow + x) * 4;
        data[dst] = bytes[source]!;
        data[dst + 1] = bytes[source + 1]!;
        data[dst + 2] = bytes[source + 2]!;
        data[dst + 3] = bytes[source + 3]!;
      }
    }
  }
  const png = encodeGeneralImagePreviewPng({ width, height, data });
  return { assetId, role, width, height, dataUrl: `data:image/png;base64,${bytesToBase64(png)}` };
}

type PendingPreview = { width: number; height: number; rgbaBase64: string; ready: Promise<GeneralImagePreview> };
const pendingPreviews = new WeakMap<GeneralImagePixels, PendingPreview>();
const pendingCriticOverviews = new WeakMap<GeneralImagePixels, PendingPreview>();

/** Preview downsampling has no publication authority; native candidates retain their original bytes. */
export async function createGeneralImagePreview(pixels: GeneralImagePixels, assetId: string, role: GeneralImagePreview['role'], criticOverview = false): Promise<GeneralImagePreview> {
  const larger = criticOverview && Math.max(pixels.width, pixels.height) > GENERAL_IMAGE_PREVIEW_EDGE;
  const maxEdge = larger ? GENERAL_IMAGE_CRITIC_OVERVIEW_EDGE : GENERAL_IMAGE_PREVIEW_EDGE;
  const memo = larger ? criticOverviewMemo : previewMemo;
  const pendingMemo = larger ? pendingCriticOverviews : pendingPreviews;
  const cached = memo.get(pixels);
  if (cached && cached.sourceWidth === pixels.width && cached.sourceHeight === pixels.height && cached.rgbaBase64 === pixels.rgbaBase64) {
    return { assetId, role, width: cached.width, height: cached.height, dataUrl: cached.dataUrl };
  }
  const pending = pendingMemo.get(pixels);
  if (pending && pending.width === pixels.width && pending.height === pixels.height && pending.rgbaBase64 === pixels.rgbaBase64) {
    return { ...await pending.ready, assetId, role };
  }
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && (generalImageByteLength(pixels.width, pixels.height) ?? 0) > ASYNC_PIXEL_YIELD_BYTES) {
    const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('./pixelPreparationClient');
    if (canPreparePixelsInWorker()) {
      const existing = pendingMemo.get(pixels);
      if (existing && existing.width === pixels.width && existing.height === pixels.height && existing.rgbaBase64 === pixels.rgbaBase64) return { ...await existing.ready, assetId, role };
      const snapshot = { width: pixels.width, height: pixels.height, rgbaBase64: pixels.rgbaBase64 };
      const ready = preparePixelsInWorker({ kind: 'preview', pixels: snapshot, assetId, role, ...(larger ? { criticOverview: true } : {}) });
      const held = { ...snapshot, ready };
      pendingMemo.set(pixels, held);
      let result: GeneralImagePreview;
      try { result = await ready; }
      finally { if (pendingMemo.get(pixels) === held) pendingMemo.delete(pixels); }
      memo.set(pixels, { sourceWidth: snapshot.width, sourceHeight: snapshot.height, rgbaBase64: snapshot.rgbaBase64, width: result.width, height: result.height, dataUrl: result.dataUrl });
      return result;
    }
  }
  const shouldYield = (generalImageByteLength(pixels.width, pixels.height) ?? 0) > ASYNC_PIXEL_YIELD_BYTES;
  let sliceStart = shouldYield ? performance.now() : 0;
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) throw new Error('Invalid image pixels.');
  if (shouldYield && performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
    await yieldPixelSlice();
    sliceStart = performance.now();
  }
  const scale = Math.min(1, maxEdge / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  let data = bytes;
  if (width !== pixels.width || height !== pixels.height) {
    data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const srcY = Math.min(pixels.height - 1, Math.floor(y / scale)) * pixels.width;
      const dstRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const source = (srcY + Math.min(pixels.width - 1, Math.floor(x / scale))) * 4;
        const dst = (dstRow + x) * 4;
        data[dst] = bytes[source]!;
        data[dst + 1] = bytes[source + 1]!;
        data[dst + 2] = bytes[source + 2]!;
        data[dst + 3] = bytes[source + 3]!;
      }
      if (shouldYield && y + 1 < height && performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
        await yieldPixelSlice();
        sliceStart = performance.now();
      }
    }
  }
  if (shouldYield && performance.now() - sliceStart >= ASYNC_SLICE_BUDGET_MS) {
    await yieldPixelSlice();
  }
  const png = encodeGeneralImagePreviewPng({ width, height, data });
  const dataUrl = `data:image/png;base64,${bytesToBase64(png)}`;
  memo.set(pixels, { sourceWidth: pixels.width, sourceHeight: pixels.height, rgbaBase64: pixels.rgbaBase64, width, height, dataUrl });
  return { assetId, role, width, height, dataUrl };
}

/** Downsamples review marks with block-OR so a single changed pixel stays visible. */
export async function createGeneralImageOverlayPreview(overlay: GeneralImagePixels, assetId: string): Promise<GeneralImagePreview> {
  const bytes = decodeGeneralImagePixels(overlay);
  if (!bytes) throw new Error('Invalid overlay pixels.');
  const scale = Math.min(1, 512 / Math.max(overlay.width, overlay.height));
  const width = Math.max(1, Math.round(overlay.width * scale));
  const height = Math.max(1, Math.round(overlay.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const startX = Math.floor(x * overlay.width / width); const endX = Math.max(startX + 1, Math.ceil((x + 1) * overlay.width / width));
    const startY = Math.floor(y * overlay.height / height); const endY = Math.max(startY + 1, Math.ceil((y + 1) * overlay.height / height));
    let found = -1;
    for (let sourceY = startY; sourceY < endY && found === -1; sourceY += 1) for (let sourceX = startX; sourceX < endX; sourceX += 1) {
      const offset = (sourceY * overlay.width + sourceX) * 4;
      if (bytes[offset + 3] !== 0) { found = offset; break; }
    }
    if (found !== -1) data.set(bytes.subarray(found, found + 4), (y * width + x) * 4);
  }
  const png = encodeGeneralImagePreviewPng({ width, height, data });
  return { assetId, role: 'candidate', width, height, dataUrl: `data:image/png;base64,${bytesToBase64(png)}` };
}

/** Repeated review crops of one immutable pixels object reuse their PNG; at most 16 per object, oldest evicted first. */
const PREVIEW_CROP_MEMO_LIMIT = 16;
const previewCropMemo = new WeakMap<GeneralImagePixels, Map<string, GeneralImagePreview>>();
const copyPreviewCrop = (preview: GeneralImagePreview): GeneralImagePreview => ({ ...preview, crop: { ...preview.crop! } });

/** Inspection crops retain source coordinates so a model cannot mistake a close-up for a new asset. */
export async function createGeneralImagePreviewCrop(pixels: GeneralImagePixels, assetId: string, role: GeneralImagePreview['role'], rect: GeneralImageInspectionRect, zoom: GeneralImageInspectionZoom = 1): Promise<GeneralImagePreview> {
  const key = `${assetId}|${role}|${rect.x},${rect.y},${rect.width},${rect.height}|${zoom}`;
  const memo = previewCropMemo.get(pixels);
  const cached = memo?.get(key);
  if (cached) return copyPreviewCrop(cached);
  let preview: GeneralImagePreview;
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && (generalImageByteLength(pixels.width, pixels.height) ?? 0) > ASYNC_PIXEL_YIELD_BYTES) {
    const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('./pixelPreparationClient');
    preview = canPreparePixelsInWorker() ? await preparePixelsInWorker({ kind: 'preview', pixels, assetId, role, rect, ...(zoom === 2 ? { zoom } : {}) }) : renderGeneralImagePreviewCrop(pixels, assetId, role, rect, zoom);
  } else preview = renderGeneralImagePreviewCrop(pixels, assetId, role, rect, zoom);
  const entries = memo ?? new Map<string, GeneralImagePreview>();
  if (!memo) previewCropMemo.set(pixels, entries);
  entries.set(key, preview);
  if (entries.size > PREVIEW_CROP_MEMO_LIMIT) entries.delete(entries.keys().next().value!);
  return copyPreviewCrop(preview);
}

export function renderGeneralImagePreviewCropFromBytes(
  sourceWidth: number,
  sourceHeight: number,
  bytes: Uint8Array,
  assetId: string,
  role: GeneralImagePreview['role'],
  rect: GeneralImageInspectionRect,
  zoom: GeneralImageInspectionZoom = 1,
): GeneralImagePreview {
  const factor = zoom === 2 ? 2 : zoom === 1 ? 1 : 0;
  if (factor === 0 || !Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.width) || !Number.isInteger(rect.height)
    || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.width * factor > 512 || rect.height * factor > 512
    || rect.x + rect.width > sourceWidth || rect.y + rect.height > sourceHeight
    || bytes.length !== sourceWidth * sourceHeight * 4) throw new Error('Invalid inspection crop.');
  const outWidth = rect.width * factor;
  const outHeight = rect.height * factor;
  const data = new Uint8Array(outWidth * outHeight * 4);
  if (factor === 1) {
    for (let y = 0; y < rect.height; y += 1) {
      const start = ((rect.y + y) * sourceWidth + rect.x) * 4;
      data.set(bytes.subarray(start, start + rect.width * 4), y * rect.width * 4);
    }
  } else {
    // Nearest-neighbor 200% zoom preserves exact pixel boundaries, anti-aliased rims and faint tonal flecks without blur.
    for (let y = 0; y < rect.height; y += 1) {
      const srcRow = (rect.y + y) * sourceWidth + rect.x;
      const dstRow0 = (y * 2) * outWidth;
      const dstRow1 = (y * 2 + 1) * outWidth;
      for (let x = 0; x < rect.width; x += 1) {
        const s = (srcRow + x) * 4;
        const r = bytes[s]!, g = bytes[s + 1]!, b = bytes[s + 2]!, a = bytes[s + 3]!;
        const d0 = (dstRow0 + x * 2) * 4;
        const d1 = (dstRow1 + x * 2) * 4;
        data[d0] = r; data[d0 + 1] = g; data[d0 + 2] = b; data[d0 + 3] = a;
        data[d0 + 4] = r; data[d0 + 5] = g; data[d0 + 6] = b; data[d0 + 7] = a;
        data[d1] = r; data[d1 + 1] = g; data[d1 + 2] = b; data[d1 + 3] = a;
        data[d1 + 4] = r; data[d1 + 5] = g; data[d1 + 6] = b; data[d1 + 7] = a;
      }
    }
  }
  const png = encodeGeneralImagePreviewPng({ width: outWidth, height: outHeight, data });
  return {
    assetId,
    role,
    width: outWidth,
    height: outHeight,
    dataUrl: `data:image/png;base64,${bytesToBase64(png)}`,
    crop: { ...rect, sourceWidth, sourceHeight, ...(factor === 2 ? { zoom: 2 as const } : {}) },
  };
}

function renderGeneralImagePreviewCrop(pixels: GeneralImagePixels, assetId: string, role: GeneralImagePreview['role'], rect: GeneralImageInspectionRect, zoom: GeneralImageInspectionZoom = 1): GeneralImagePreview {
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) throw new Error('Invalid inspection crop.');
  return renderGeneralImagePreviewCropFromBytes(pixels.width, pixels.height, bytes, assetId, role, rect, zoom);
}

export function measureGeneralImageCandidateFromBytes(
  width: number,
  height: number,
  before: Uint8Array,
  after: Uint8Array,
  support: Uint8Array | null,
  hasMask: boolean,
): GeneralImageMeasurement {
  let changedPixels = 0; let delta = 0; let outside = 0; let opaquePixels = 0;
  for (let i = 0; i < before.length; i += 4) {
    const d0 = Math.abs(before[i]! - after[i]!);
    const d1 = Math.abs(before[i + 1]! - after[i + 1]!);
    const d2 = Math.abs(before[i + 2]! - after[i + 2]!);
    const d3 = Math.abs(before[i + 3]! - after[i + 3]!);
    const sum = d0 + d1 + d2 + d3;
    if (sum > 0) {
      changedPixels += 1;
      delta += sum;
      if (support && support[i + 3] === 0) {
        const m = Math.max(d0, d1, d2, d3);
        if (m > outside) outside = m;
      }
    }
    if (after[i + 3] === 255) opaquePixels += 1;
  }
  return { changedPixels, totalPixels: width * height, meanAbsoluteDelta: delta / before.length, maxOutsideMaskDelta: hasMask ? outside : null, opaquePixels };
}

/** A mask's transparent pixels are protected; every channel must be byte-identical there. */
export function measureGeneralImageCandidate(source: GeneralImagePixels, candidate: GeneralImagePixels, mask: GeneralImagePixels | null): GeneralImageMeasurement | null {
  if (source.width !== candidate.width || source.height !== candidate.height || (mask && (mask.width !== source.width || mask.height !== source.height))) return null;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate);
  const support = mask ? decodeGeneralImagePixels(mask) : null;
  if (!before || !after || (mask && !support)) return null;
  return measureGeneralImageCandidateFromBytes(source.width, source.height, before, after, support, mask !== null);
}

export function measureGeneralImageVerifiedFactsFromBytes(
  sourceWidth: number,
  sourceHeight: number,
  before: Uint8Array,
  candidateWidth: number,
  candidateHeight: number,
  after: Uint8Array,
  support: Uint8Array | null,
  hasMask: boolean,
): GeneralImageVerifiedFacts {
  const totalPixels = sourceWidth * sourceHeight;
  if (sourceWidth !== candidateWidth || sourceHeight !== candidateHeight) {
    return Object.freeze({
      dimensionsMatchSource: false,
      sourceWidth,
      sourceHeight,
      candidateWidth,
      candidateHeight,
      totalPixels,
      changedPixels: totalPixels,
      sourceAlphaPreserved: false,
      alphaMismatchPixels: totalPixels,
      maxAlphaDelta: 255,
      permissionMaskPresent: hasMask,
      outsidePermissionPreserved: hasMask ? false : null,
      outsidePermissionMismatchPixels: hasMask ? totalPixels : null,
      maxOutsidePermissionDelta: hasMask ? 255 : null,
    });
  }
  let changedPixels = 0; let alphaMismatchPixels = 0; let maxAlphaDelta = 0; let outsideMismatchPixels = 0; let maxOutsideDelta = 0;
  for (let i = 0; i < before.length; i += 4) {
    const d0 = Math.abs(before[i]! - after[i]!);
    const d1 = Math.abs(before[i + 1]! - after[i + 1]!);
    const d2 = Math.abs(before[i + 2]! - after[i + 2]!);
    const alphaDelta = Math.abs(before[i + 3]! - after[i + 3]!);
    const pixelMaxDelta = Math.max(d0, d1, d2, alphaDelta);
    if (alphaDelta > 0) {
      alphaMismatchPixels += 1;
      if (alphaDelta > maxAlphaDelta) maxAlphaDelta = alphaDelta;
    }
    if (pixelMaxDelta > 0) {
      changedPixels += 1;
      if (support && support[i + 3] === 0) {
        outsideMismatchPixels += 1;
        if (pixelMaxDelta > maxOutsideDelta) maxOutsideDelta = pixelMaxDelta;
      }
    }
  }
  const detail = measureGeneralImageDetailRetention(before, after, sourceWidth, sourceHeight);
  return Object.freeze({
    dimensionsMatchSource: true,
    sourceWidth,
    sourceHeight,
    candidateWidth,
    candidateHeight,
    totalPixels,
    changedPixels,
    sourceAlphaPreserved: alphaMismatchPixels === 0 && maxAlphaDelta === 0,
    alphaMismatchPixels,
    maxAlphaDelta,
    permissionMaskPresent: hasMask,
    outsidePermissionPreserved: hasMask ? outsideMismatchPixels === 0 && maxOutsideDelta === 0 : null,
    outsidePermissionMismatchPixels: hasMask ? outsideMismatchPixels : null,
    maxOutsidePermissionDelta: hasMask ? maxOutsideDelta : null,
    ...(detail.tilesMeasured > 0 ? { detailTilesMeasured: detail.tilesMeasured, detailRetainedPercent: detail.retainedPercent, detailLossTiles: detail.lossTiles } : {}),
  });
}

/**
 * Computes deterministic byte-level preservation facts across the ORIGINAL source, a candidate, and the ORIGINAL task
 * permission mask. Browser and worker share this one measurement; pass the task's permission asset (null for a
 * whole-image permission), never an effective region, repair footprint, or other narrowed support.
 */
export function measureGeneralImageVerifiedFacts(source: GeneralImagePixels, candidate: GeneralImagePixels, mask: GeneralImagePixels | null): GeneralImageVerifiedFacts | null {
  if (mask && (mask.width !== source.width || mask.height !== source.height)) return null;
  const before = decodeGeneralImagePixels(source);
  const after = decodeGeneralImagePixels(candidate);
  const support = mask ? decodeGeneralImagePixels(mask) : null;
  if (!before || !after || (mask && !support)) return null;
  return measureGeneralImageVerifiedFactsFromBytes(source.width, source.height, before, candidate.width, candidate.height, after, support, mask !== null);
}

export function formatGeneralImageVerifiedFactsFeedback(facts: GeneralImageVerifiedFacts): string {
  const dims = facts.dimensionsMatchSource
    ? `dimensionsMatchSource=true (${dimensionText(facts.candidateWidth, facts.candidateHeight, '')})`
    : `dimensionsMatchSource=false (${dimensionText(facts.candidateWidth, facts.candidateHeight, '')} vs ${dimensionText(facts.sourceWidth, facts.sourceHeight, '')})`;
  const alpha = facts.sourceAlphaPreserved
    ? `sourceAlphaPreserved=true (0/${facts.totalPixels} mismatched, maxAlphaDelta=0)`
    : `sourceAlphaPreserved=false (${facts.alphaMismatchPixels}/${facts.totalPixels} mismatched, maxAlphaDelta=${facts.maxAlphaDelta})`;
  const outside = !facts.permissionMaskPresent
    ? 'permissionMaskPresent=false'
    : facts.outsidePermissionPreserved
      ? 'outsidePermissionPreserved=true (0 mismatched, maxOutsidePermissionDelta=0)'
      : `outsidePermissionPreserved=false (${facts.outsidePermissionMismatchPixels} mismatched, maxOutsidePermissionDelta=${facts.maxOutsidePermissionDelta})`;
  const detail = facts.detailTilesMeasured === undefined ? '' : `; detailRetainedPercent=${facts.detailRetainedPercent} across ${facts.detailTilesMeasured} changed textured tiles (${facts.detailLossTiles} below 60% of source fine detail)`;
  return `Verified harness facts: ${dims}; ${alpha}; ${outside}${detail}.`;
}

/** Encoding stays local and retains every straight-alpha byte. */
export async function encodeGeneralImagePixelsAsync(width: number, height: number, rgba: Uint8Array): Promise<GeneralImagePixels | null> {
  if (generalImageByteLength(width, height) !== rgba.length) return null;
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && rgba.length > ASYNC_PIXEL_YIELD_BYTES) {
    const [{ canPreparePixelsInWorker, preparePixelsInWorker }, { seedGeneralImagePixelDigest }] = await Promise.all([
      import('./pixelPreparationClient'),
      import('./pixelDigest'),
    ]);
    if (canPreparePixelsInWorker()) {
      const prepared = await preparePixelsInWorker({ kind: 'encodeSource', width, height, rgba });
      if (!prepared) return null;
      seedGeneralImagePreviewMemo(prepared.pixels, prepared.preview);
      seedGeneralImagePixelDigest(prepared.pixels, prepared.sha256);
      return prepared.pixels;
    }
  }
  return encodeGeneralImagePixels(width, height, rgba);
}

/** PNG encoding does not pass straight-alpha pixels through a premultiplied canvas. */
export async function encodeGeneralImagePng(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array> {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return encodeRgba8Png({ width, height, data: rgba });
  const { canPreparePixelsInWorker, preparePixelsInWorker } = await import('./pixelPreparationClient');
  if (canPreparePixelsInWorker()) return preparePixelsInWorker({ kind: 'png', width, height, rgba });
  return encodeRgba8Png({ width, height, data: rgba });
}
