import type { DecodedImagePayload, ForeignImageDecodeReply, ForeignImageDecodeRequest, ImageDecodeRequest } from './decodeWorkerClient';
import { decodeImageSurface } from './decodeImageSurface';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ImageDecodeRequest | ForeignImageDecodeRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  const request = event.data;
  // The HEIC job is imported on first use, so a JPEG or PNG decode never fetches the HEIC decoder's wrapper.
  const decoded: Promise<DecodedImagePayload | ForeignImageDecodeReply> = 'foreign' in request
    ? import('./foreignImageDecode').then(({ decodeForeignImageForOpen }) => decodeForeignImageForOpen(request))
    // Bytes the caller already read arrive with the request, so the file is not read a second time.
    : decodeImageSurface(request, request.bytes);
  void decoded.then(payload => {
    scope.postMessage(payload, 'png' in payload ? [] : ['pixels' in payload ? payload.pixels.data.buffer as ArrayBuffer : payload.bitmap]);
  }).catch((error: unknown) => {
    scope.postMessage({ error: error instanceof Error ? error.message : 'The image could not be decoded.' });
  });
};
