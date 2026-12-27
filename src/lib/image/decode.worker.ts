import type { CollageDecodeReply, CollageDecodeRequest, DecodedImagePayload, DecodeWorkerEnd, ForeignImageDecodeReply, ForeignImageDecodeRequest, ImageDecodeRequest } from './decodeWorkerClient';
import { decodeImageSurface } from './decodeImageSurface';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ImageDecodeRequest | ForeignImageDecodeRequest | CollageDecodeRequest | DecodeWorkerEnd>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  close(): void;
};

scope.onmessage = (event) => {
  const request = event.data;
  if (request === 'end') { scope.close(); return; }
  // The HEIC and collage jobs are imported on first use, so a JPEG or PNG open never fetches them.
  const decoded: Promise<DecodedImagePayload | ForeignImageDecodeReply | CollageDecodeReply> = 'collage' in request
    ? import('./collageDecode').then(({ decodeCollageInWorker }) => decodeCollageInWorker(request))
    : 'foreign' in request
      ? import('./foreignImageDecode').then(({ decodeForeignImageForOpen }) => decodeForeignImageForOpen(request))
      // Bytes the caller already read arrive with the request, so the file is not read a second time.
      : decodeImageSurface(request, request.bytes);
  void decoded.then(payload => {
    const transfer: Transferable[] = 'png' in payload || 'thumb' in payload
      ? []
      : 'pixels' in payload
        ? [payload.pixels.data.buffer as ArrayBuffer]
        : 'deepPixels' in payload
          ? [payload.deepPixels.data.buffer as ArrayBuffer]
          : [payload.bitmap];
    scope.postMessage(payload, transfer);
  }).catch((error: unknown) => {
    // The name and a string code cross with the message, so the page can tell a plain refusal (a TIFF layout it
    // does not read) from a damaged file without importing the decoder.
    if (!(error instanceof Error)) { scope.postMessage({ error: 'The image could not be decoded.' }); return; }
    const code = (error as { code?: unknown }).code;
    scope.postMessage({ error: error.message, name: error.name, ...(typeof code === 'string' ? { code } : {}) });
  });
};
