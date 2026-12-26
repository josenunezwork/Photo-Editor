import { preloadExportResizeWasm, resizeExportPixels } from './resize';
import { encodeExportSample } from './previewEstimate';
import { exportResamplePlan, resampleExportPixels } from './exportResample';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';
import { encodeDeepPixelsToBlob, encodePixelsToBlob, setWebpEncoder } from './exportEncoders';
import type { EncoderRequest, EncoderResponse } from './encoderWorker';
import type { PixelBuffer } from './exportFormats';
import { isRecord } from '@/lib/guards';

/** PNG decodes without a canvas, so straight alpha is not premultiplied; other formats go through an unconverted bitmap. */
async function decodeBlobPixels(blob: Blob): Promise<PixelBuffer> {
  if (blob.type === 'image/png') return decodePngPixels(new Uint8Array(await blob.arrayBuffer()));
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image preview is unavailable in this browser.');
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer) };
  } finally { bitmap.close(); }
}

/** Set once the lazy glue fails to load; later requests in this worker session skip the import and use the standard encoder. */
let mozjpegImportFailed = false;

/**
 * High-compression JPEG is opt-in: the MozJPEG glue (a separate on-demand chunk, never install-precached) is fetched
 * only for a JPEG request that asks for it. `import()` is cached by the module system, so the glue and its pinned WASM load once.
 * A load failure (offline, Data Saver, a 404 on the hashed chunk) never fails the export: no encoder is registered, so
 * exportEncoders.ts falls back to the standard JPEG encoders, and the failure is logged once and latched for this worker session.
 */
async function ensureMozjpegRegistered(options: EncoderRequest['options']): Promise<void> {
  if (options.format !== 'jpeg' || mozjpegImportFailed) return;
  const mode = options.jpegCompression;
  if (mode !== 'mozjpeg' && mode !== 'mozjpeg-baseline') return;
  try {
    await import('./mozjpegRegister');
  } catch (error) {
    mozjpegImportFailed = true;
    // eslint-disable-next-line no-console -- deliberate, once per worker session: the orchestrator ruling asks for the fallback to be logged.
    console.warn('High-compression JPEG could not be loaded; exporting with the standard JPEG encoder.', error);
  }
}

// Safari's canvas writes no WebP. Its encoder (`export-webp`, 134 kB with its wasm) is fetched here when the first one is wanted there.
setWebpEncoder(async (...pixels) => {
  const { encodeWebp } = await import('./webpEncode').catch((cause: unknown) => { throw new Error(EXPORT_DELIVERY_COPY.webpNotLoaded, { cause }); });
  return encodeWebp(...pixels);
});

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<EncoderRequest>) => void) | null;
  postMessage: (response: EncoderResponse) => void;
};
scope.onmessage = ({ data: request }) => {
  void (async () => {
    try {
      await ensureMozjpegRegistered(request.options);
      if (request.sample) {
        scope.postMessage({ id: request.id, ...await encodeExportSample(request.sample, request.options, encodePixelsToBlob) });
        return;
      }
      if (request.deep) {
        scope.postMessage({ id: request.id, blob: await encodeDeepPixelsToBlob(request.deep.pixels, request.deep.options) });
        return;
      }
      if (request.exactPng) {
        if (!request.pixels) throw new Error('There are no pixels to export.');
        const { data, width, height } = request.pixels;
        // Refused here for both encoders: the wasm one would write a file too large to open again.
        checkedRgba8BufferByteLength(width, height, 'PNG image');
        const { encodePngWasm, PNG_WASM_PACK_MODE } = await import('./pngWasmEncode');
        const bytes = await encodePngWasm(data, width, height, PNG_WASM_PACK_MODE)
          ?? (await import('./pngWriter')).encodeRgba8Png(request.pixels);
        scope.postMessage({ id: request.id, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }) });
        return;
      }
      let pixels = request.pixels ?? (request.blob ? await decodeBlobPixels(request.blob) : undefined);
      if (!pixels) throw new Error('There are no pixels to export.');
      let options = request.options;
      let resampled: PixelBuffer | undefined;
      if (request.keepResampled) {
        // A preview keeps the resampled pixels, so the next Quality or format encodes them without resampling again.
        const plan = exportResamplePlan(pixels.width, pixels.height, options);
        const next = await resampleExportPixels(pixels, plan);
        if (next !== pixels) { resampled = next; pixels = next; options = plan.options; }
      }
      // High-compression JPEG (`request.options.jpegCompression`) uses the encoder registered lazily by ensureMozjpegRegistered.
      const blob = await encodePixelsToBlob(pixels, options);
      scope.postMessage({ id: request.id, blob, thumbnailPending: !!request.previewMaxEdge, ...(resampled ? { resampled } : {}) });
      if (request.previewMaxEdge) {
        // Decode the encoded artifact here so the main thread never presents a 48 MP image element.
        const decoded = await decodeBlobPixels(blob);
        const scale = Math.min(1, request.previewMaxEdge / Math.max(decoded.width, decoded.height));
        const targetWidth = Math.max(1, Math.round(decoded.width * scale));
        const targetHeight = Math.max(1, Math.round(decoded.height * scale));
        if (targetWidth !== decoded.width || targetHeight !== decoded.height) {
          await preloadExportResizeWasm();
        }
        const preview = resizeExportPixels(decoded, targetWidth, targetHeight);
        scope.postMessage({ id: request.id, blob: await encodePixelsToBlob(preview, { format: 'png' }), thumbnail: true });
      }
    } catch (error) {
      scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : 'The image could not be encoded. Try another format.' });
    }
  })();
};

// Instances remain isolated: the name chooses the closed protocol before any message arrives.
if (self.name === 'process' || self.name === 'zip') {
  // The size-pack code is stored in the background, not at install, so it loads here only for the workers that need it.
  // Requests that arrive first wait for it: a worker drops a message that finds no handler.
  const waiting: MessageEvent<unknown>[] = [];
  // The page matches a failure by the zip's id or the pack's generation.
  const key = self.name === 'zip' ? 'id' : 'generation';
  const failureReply = (data: unknown) => {
    const value = isRecord(data) ? data[key] : undefined;
    return { [key]: typeof value === 'string' ? value : '', failed: true };
  };
  self.onmessage = (event: MessageEvent<unknown>) => { waiting.push(event); };
  void import('./pngSizePack/sizePack.worker').then(
    ({ installSizePackWorker }) => { installSizePackWorker(failureReply); },
    () => { self.onmessage = (event: MessageEvent<unknown>) => self.postMessage(failureReply(event.data)); },
  ).then(() => { for (const event of waiting.splice(0)) self.onmessage?.(event); });
}

if (self.name === 'convert-photos') {
  const waiting: MessageEvent<unknown>[] = [];
  const fail = (data: unknown) => ({
    id: isRecord(data) && typeof data.id === 'number' ? data.id : 0,
    task: isRecord(data) && typeof data.task === 'string' ? data.task : 'convert',
    ok: false,
    error: 'Could not start the converter.',
  });
  self.onmessage = (event: MessageEvent<unknown>) => { waiting.push(event); };
  void import('./convertPhotos/convertPhotos.worker').then(
    ({ installConvertPhotosWorker }) => { installConvertPhotosWorker(); },
    () => { self.onmessage = (event: MessageEvent<unknown>) => self.postMessage(fail(event.data)); },
  ).then(() => { for (const event of waiting.splice(0)) self.onmessage?.(event); });
}
