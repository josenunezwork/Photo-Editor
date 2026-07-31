/**
 * Produces the single, bounded image a user reviews before an optional region
 * suggestion request. This is a browser-local ingestion boundary: it decodes
 * the exact source Blob, copies it into a fresh PNG, and never performs editor
 * compositing or any network activity.
 */

import { probeAiExampleEncodedDimensions, type AiExampleEncodedMime } from '@/lib/image/encodedDimensions';

export const REGION_SUGGESTION_PREVIEW_MIME_TYPE = 'image/png' as const;
export const REGION_SUGGESTION_PREVIEW_MAX_EDGE = 512;
export const REGION_SUGGESTION_PREVIEW_MAX_BYTES = 1024 * 1024;

export interface RegionSuggestionPreview {
  blob: Blob;
  byteLength: number;
  dataUrl: string;
  height: number;
  mimeType: typeof REGION_SUGGESTION_PREVIEW_MIME_TYPE;
  sourceHeight: number;
  sourceWidth: number;
  width: number;
}

/**
 * Captured from the already-local decoded image (for example an image
 * element's `naturalWidth`/`naturalHeight`). It is required so an EXIF-rotated
 * JPEG cannot silently bind unrotated header dimensions to a reviewed PNG.
 */
export interface RegionSuggestionDecodedUprightDimensions {
  height: number;
  width: number;
}

export interface RegionSuggestionPreviewBitmap {
  close: () => void;
  height: number;
  width: number;
}

export interface RegionSuggestionPreviewCanvas {
  convertToBlob?: (options?: ImageEncodeOptions) => Promise<Blob>;
  getContext: (contextId: '2d', options?: CanvasRenderingContext2DSettings) => unknown;
  toBlob?: (callback: BlobCallback, type?: string) => void;
}

export interface RegionSuggestionPreviewDependencies {
  createCanvas?: (height: number, width: number) => RegionSuggestionPreviewCanvas | null;
  createImageBitmap?: (source: Blob, options?: ImageBitmapOptions) => Promise<RegionSuggestionPreviewBitmap>;
  probeEncodedDimensions?: (source: Blob, mimeType: AiExampleEncodedMime) => Promise<{ height: number; width: number }>;
}

type PixelContext = Pick<CanvasRenderingContext2D, 'clearRect' | 'drawImage'>;

function fail(message: string): never { throw new Error(`Region suggestion preview failed closed: ${message}`); }

function validDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= 0x7fff_ffff;
}

function previewDimensions(sourceWidth: number, sourceHeight: number): { height: number; width: number } {
  if (!validDimension(sourceWidth) || !validDimension(sourceHeight)) fail('decoded source dimensions are invalid.');
  const longest = Math.max(sourceWidth, sourceHeight);
  if (longest <= REGION_SUGGESTION_PREVIEW_MAX_EDGE) return { height: sourceHeight, width: sourceWidth };
  const scale = REGION_SUGGESTION_PREVIEW_MAX_EDGE / longest;
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  if (width > REGION_SUGGESTION_PREVIEW_MAX_EDGE || height > REGION_SUGGESTION_PREVIEW_MAX_EDGE) fail('preview dimensions exceed the edge limit.');
  return { height, width };
}

function decodedUprightDimensions(
  witness: RegionSuggestionDecodedUprightDimensions,
  encoded: { height: number; width: number },
): RegionSuggestionDecodedUprightDimensions {
  if (!validDimension(witness.width) || !validDimension(witness.height)) fail('decoded-upright source dimensions are invalid.');
  const matchesEncoded = witness.width === encoded.width && witness.height === encoded.height;
  const matchesAxisSwap = witness.width === encoded.height && witness.height === encoded.width;
  if (!matchesEncoded && !matchesAxisSwap) fail('decoded-upright dimensions do not match the encoded source.');
  return { height: witness.height, width: witness.width };
}

function isPixelContext(value: unknown): value is PixelContext {
  return value !== null && typeof value === 'object'
    && 'clearRect' in value && typeof value.clearRect === 'function'
    && 'drawImage' in value && typeof value.drawImage === 'function';
}

function defaultCanvas(height: number, width: number): RegionSuggestionPreviewCanvas | null {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.height = height;
  canvas.width = width;
  return canvas;
}

async function encodePng(canvas: RegionSuggestionPreviewCanvas): Promise<Blob> {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type: REGION_SUGGESTION_PREVIEW_MIME_TYPE });
  if (typeof canvas.toBlob !== 'function') fail('a PNG encoder is unavailable.');
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob?.((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Region suggestion preview failed closed: PNG encoding returned no bytes.'));
    }, REGION_SUGGESTION_PREVIEW_MIME_TYPE);
  });
}

function pngDimensions(bytes: Uint8Array): { height: number; width: number } | null {
  if (bytes.byteLength < 24
    || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47
    || bytes[4] !== 13 || bytes[5] !== 10 || bytes[6] !== 26 || bytes[7] !== 10
    || bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13
    || bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return validDimension(width) && validDimension(height) ? { height, width } : null;
}

function base64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    encoded += alphabet[first >>> 2]!;
    encoded += alphabet[((first & 0x03) << 4) | ((second ?? 0) >>> 4)]!;
    encoded += second === undefined ? '=' : alphabet[((second & 0x0f) << 2) | ((third ?? 0) >>> 6)]!;
    encoded += third === undefined ? '=' : alphabet[third & 0x3f]!;
  }
  return encoded;
}

/**
 * Returns fresh metadata-free PNG bytes and a data URL encoded from those same
 * bytes. The data URL is intentionally the only display/send representation.
 */
export async function buildRegionSuggestionPreview(
  source: Blob,
  decodedUprightSource: RegionSuggestionDecodedUprightDimensions,
  dependencies: RegionSuggestionPreviewDependencies = {},
): Promise<RegionSuggestionPreview> {
  if (!(source instanceof Blob) || source.size < 1) fail('an exact non-empty source Blob is required.');
  const decode = dependencies.createImageBitmap ?? globalThis.createImageBitmap;
  if (typeof decode !== 'function') fail('a browser image decoder is unavailable.');

  const sourceMime = source.type.toLowerCase();
  if (sourceMime !== 'image/png' && sourceMime !== 'image/jpeg' && sourceMime !== 'image/webp') {
    fail('the source MIME is unsupported for a safe preview.');
  }
  let encodedSource: { height: number; width: number };
  try {
    encodedSource = await (dependencies.probeEncodedDimensions ?? probeAiExampleEncodedDimensions)(source, sourceMime);
  } catch {
    fail('encoded source dimensions could not be safely bounded before decoding.');
  }
  const sourceDimensions = decodedUprightDimensions(decodedUprightSource, encodedSource);
  const dimensions = previewDimensions(sourceDimensions.width, sourceDimensions.height);

  const bitmap = await decode(source, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
    resizeHeight: dimensions.height,
    resizeQuality: 'high',
    resizeWidth: dimensions.width,
  });
  try {
    if (bitmap.width !== dimensions.width || bitmap.height !== dimensions.height) {
      fail('decoder resize dimensions do not match the bounded preview.');
    }
    const canvas = (dependencies.createCanvas ?? defaultCanvas)(dimensions.height, dimensions.width);
    if (!canvas) fail('a Canvas2D preview surface is unavailable.');
    const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });
    if (!isPixelContext(context)) fail('a Canvas2D preview context is unavailable.');
    // Canvas2D is solely the local decode/resize boundary, never the editor compositor.
    context.clearRect(0, 0, dimensions.width, dimensions.height);
    context.drawImage(bitmap as unknown as CanvasImageSource, 0, 0, dimensions.width, dimensions.height);
    const blob = await encodePng(canvas);
    if (!(blob instanceof Blob) || blob.type !== REGION_SUGGESTION_PREVIEW_MIME_TYPE) fail('PNG encoder returned an invalid MIME type.');
    if (blob.size < 1 || blob.size > REGION_SUGGESTION_PREVIEW_MAX_BYTES) fail('PNG byte length exceeds the preview limit.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const encodedDimensions = pngDimensions(bytes);
    if (!encodedDimensions || encodedDimensions.width !== dimensions.width || encodedDimensions.height !== dimensions.height) {
      fail('PNG dimensions do not match the reviewed preview.');
    }
    return Object.freeze({
      blob,
      byteLength: bytes.byteLength,
      dataUrl: `data:${REGION_SUGGESTION_PREVIEW_MIME_TYPE};base64,${base64(bytes)}`,
      height: dimensions.height,
      mimeType: REGION_SUGGESTION_PREVIEW_MIME_TYPE,
      sourceHeight: sourceDimensions.height,
      sourceWidth: sourceDimensions.width,
      width: dimensions.width,
    });
  } finally {
    bitmap.close();
  }
}
