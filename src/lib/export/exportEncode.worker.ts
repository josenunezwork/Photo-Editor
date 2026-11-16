import { resizeExportPixels } from './resize';
import { encodeExportSample } from './previewEstimate';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeDeepPixelsToBlob, encodePixelsToBlob } from './encoding';
import type { EncoderRequest, EncoderResponse } from './encoderWorker';
import { installSizePackWorker } from './pngSizePack/sizePack.worker';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<EncoderRequest>) => void) | null;
  postMessage: (response: EncoderResponse) => void;
};
scope.onmessage = ({ data: request }) => {
  void (async () => {
    try {
      if (request.sample) {
        scope.postMessage({ id: request.id, ...await encodeExportSample(request.sample, request.options, encodePixelsToBlob) });
        return;
      }
      if (request.deep) {
        scope.postMessage({ id: request.id, blob: await encodeDeepPixelsToBlob(request.deep.pixels, request.deep.options) });
        return;
      }
      let pixels = request.pixels;
      if (!pixels && request.blob?.type === 'image/png') {
        pixels = await decodePngPixels(new Uint8Array(await request.blob.arrayBuffer()));
      }
      if (!pixels && request.blob) {
        const bitmap = await createImageBitmap(request.blob, { colorSpaceConversion: 'none' });
        try {
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Image preview is unavailable in this browser.');
          context.drawImage(bitmap, 0, 0);
          const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
          pixels = { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer) };
        } finally { bitmap.close(); }
      }
      if (!pixels) throw new Error('There are no pixels to export.');
      const blob = await encodePixelsToBlob(pixels, request.options);
      scope.postMessage({ id: request.id, blob, thumbnailPending: !!request.previewMaxEdge });
      if (request.previewMaxEdge) {
        // Decode the encoded artifact here so the main thread never presents a 48 MP image element.
        let decoded;
        if (blob.type === 'image/png') decoded = await decodePngPixels(new Uint8Array(await blob.arrayBuffer()));
        else {
          const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
          try {
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Image preview is unavailable in this browser.');
            context.drawImage(bitmap, 0, 0);
            const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
            decoded = { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer) };
          } finally { bitmap.close(); }
        }
        const scale = Math.min(1, request.previewMaxEdge / Math.max(decoded.width, decoded.height));
        const preview = resizeExportPixels(decoded, Math.max(1, Math.round(decoded.width * scale)), Math.max(1, Math.round(decoded.height * scale)));
        scope.postMessage({ id: request.id, blob: await encodePixelsToBlob(preview, { format: 'png' }), thumbnail: true });
      }
    } catch (error) {
      scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : 'The image could not be encoded. Try another format.' });
    }
  })();
};

// Instances remain isolated: the name chooses the closed protocol before any message arrives.
if (self.name === 'process' || self.name === 'zip') installSizePackWorker();
