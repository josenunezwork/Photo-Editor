import type { ImageDecodeRequest } from './decodeWorkerClient';
import { decodeImageSurface } from './decodeImageSurface';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ImageDecodeRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (event) => {
  void decodeImageSurface(event.data).then(payload => {
    scope.postMessage(payload, ['pixels' in payload ? payload.pixels.data.buffer as ArrayBuffer : payload.bitmap]);
  }).catch((error: unknown) => {
    scope.postMessage({ error: error instanceof Error ? error.message : 'The image could not be decoded.' });
  });
};
