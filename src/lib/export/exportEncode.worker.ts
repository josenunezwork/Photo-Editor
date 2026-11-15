import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeDeepPixelsToBlob, encodePixelsToBlob } from './encoding';
import type { EncoderRequest, EncoderResponse } from './encoderWorker';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<EncoderRequest>) => void) | null;
  postMessage: (response: EncoderResponse) => void;
};
scope.onmessage = ({ data: request }) => {
  void (async () => {
    try {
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
      scope.postMessage({ id: request.id, blob: await encodePixelsToBlob(pixels, request.options) });
    } catch (error) {
      scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : 'The image could not be encoded. Try another format.' });
    }
  })();
};
