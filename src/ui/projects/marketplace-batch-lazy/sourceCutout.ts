import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { COPY } from './marketplaceBatchCopy';
import type { LoadedInput, MarketplaceInputItem, MarketplaceInputRoute } from './marketplaceRun';

export function needsSourceCutout(route: MarketplaceInputRoute): boolean {
  return route.route === 'skip' && (route.reason === 'opaque' || route.reason === 'jpeg');
}

export function retainMarketplaceInput(item: MarketplaceInputItem, input: LoadedInput): MarketplaceInputItem {
  const saved = input.kind === 'bytes' ? { ...input, bytes: new Uint8Array(input.bytes) } : { ...input, rgba: new Uint8Array(input.rgba) };
  return { ...item, async load() { return saved.kind === 'bytes' ? { ...saved, bytes: new Uint8Array(saved.bytes) } : { ...saved, rgba: new Uint8Array(saved.rgba) }; } };
}

function checkCancelled(signal: AbortSignal): void { signal.throwIfAborted(); }
function checkSize(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 16 * 1024 * 1024) throw new Error(COPY.cutoutTooLarge);
}
async function decodeSource(input: LoadedInput) {
  if (input.kind === 'pixels') { checkSize(input.width, input.height); return { width: input.width, height: input.height, rgba: new Uint8Array(input.rgba) }; }
  if (input.bytes[0] === 137) {
    const header = new DataView(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength);
    checkSize(header.getUint32(16), header.getUint32(20));
    const decoded = await decodePngPixels(input.bytes);
    return { width: decoded.width, height: decoded.height, rgba: new Uint8Array(decoded.data) };
  }
  const blob = new Blob([new Uint8Array(input.bytes)], { type: 'image/jpeg' });
  const dimensions = await probeAiExampleEncodedDimensions(blob, 'image/jpeg');
  checkSize(dimensions.width, dimensions.height);
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'default', imageOrientation: 'from-image' });
  try {
    checkSize(bitmap.width, bitmap.height);
    // JPEG is opaque; this decoding readback cannot quantize transparent source colours.
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!context) throw new Error(COPY.cutoutFailed);
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, rgba: new Uint8Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data) };
  } finally { bitmap.close(); }
}

export function applySubjectAlpha(rgba: Uint8Array, alpha: Uint8Array): Uint8Array {
  if (rgba.length !== alpha.length * 4 || !alpha.length) throw new Error(COPY.cutoutFailed);
  const result = new Uint8Array(rgba);
  let visible = false, transparent = false;
  for (let i = 0; i < alpha.length; i++) {
    const value = Math.round(rgba[i * 4 + 3]! * alpha[i]! / 255);
    result[i * 4 + 3] = value;
    visible ||= value >= 128; transparent ||= value < 255;
  }
  if (!visible || !transparent) throw new Error(COPY.cutoutEmpty);
  return result;
}

export class MarketplaceSubjectNotFound extends Error {
  constructor(readonly item: MarketplaceInputItem, readonly preview: Blob) { super(COPY.cutoutEmpty); }
}

export async function keepMarketplaceBackground(item: MarketplaceInputItem, signal: AbortSignal) {
  const loaded = await item.load(signal);
  checkCancelled(signal);
  const pixels = await decodeSource(loaded);
  checkCancelled(signal);
  return retainMarketplaceInput({ ...item, identity: undefined, keepBackground: true }, { kind: 'pixels', ...pixels });
}

export async function cutoutMarketplaceInput(item: MarketplaceInputItem, signal: AbortSignal, progress: (message: string) => void) {
  checkCancelled(signal);
  const loaded = await item.load(signal);
  checkCancelled(signal);
  if (item.identity !== undefined) {
    const hash = await sha256Bytes(loaded.kind === 'bytes' ? loaded.bytes : loaded.rgba);
    const identity = loaded.kind === 'bytes' ? hash : `${loaded.width}:${loaded.height}:${hash}`;
    if (item.identity !== identity) throw new Error(COPY.cutoutChanged);
  }
  const pixels = await decodeSource(loaded);
  checkCancelled(signal);
  progress(COPY.cutoutLoading);
  let alpha: Uint8Array | null = null;
  try {
    const [{ LocalSegmentationRuntime }, masks] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'),
      import('@/lib/automation/spatial/localSegmentation'),
    ]);
    const runtime = new LocalSegmentationRuntime();
    try {
      await runtime.initialize(signal);
      checkCancelled(signal);
      const source = Object.freeze({});
      const binding = { source, document: source, documentId: item.id, revision: 0, generation: 0, sourceDigest: await sha256Bytes(pixels.rgba), width: pixels.width, height: pixels.height };
      progress(COPY.cutoutWorking(item.name));
      const candidate = await runtime.segmentSelection({ binding, rgba: pixels.rgba, kind: 'subject', signal });
      alpha = masks.readLocalSegmentationSelectionCandidateAlpha8(candidate);
    } finally { runtime.dispose(); }
  } catch { checkCancelled(signal); }
  checkCancelled(signal);
  const chosen = chooseMarketplaceCutout({ ...pixels, data: pixels.rgba }, alpha);
  if (!chosen) {
    const bytes = await encodeRgba8Png({ width: pixels.width, height: pixels.height, data: pixels.rgba });
    checkCancelled(signal);
    throw new MarketplaceSubjectNotFound(retainMarketplaceInput(item, loaded), new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
  }
  const rgba = applySubjectAlpha(pixels.rgba, chosen.alpha);
  const bytes = await encodeRgba8Png({ width: pixels.width, height: pixels.height, data: rgba });
  checkCancelled(signal);
  return { item: retainMarketplaceInput({ ...item, identity: undefined }, { kind: 'bytes', bytes }), preview: new Blob([new Uint8Array(bytes)], { type: 'image/png' }) };
}
