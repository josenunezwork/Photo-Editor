import { writeFloat32AsHalfBits } from '@/engine/gl/rawTextureSnapshot';
import { enlargeBand, type DetailBand } from '@/lib/detailUpscale';

/** `ready` comes once, when the worker has started; after that each band is answered with its pixels or `failed`. */
export type DetailUpscaleWorkerReply = 'failed' | 'ready' | Uint16Array<ArrayBuffer>;

const scope = globalThis as unknown as {
  addEventListener: (type: 'message', listener: (event: MessageEvent<DetailBand>) => void) => void;
  postMessage: (reply: DetailUpscaleWorkerReply, transfer: Transferable[]) => void;
};

/** Image Size's Detail away from the page. It holds nothing but its band: the page cancels by ending it. */
scope.addEventListener('message', ({ data }) => {
  try {
    const tiles = enlargeBand(data, writeFloat32AsHalfBits);
    let tile = tiles.next();
    while (!tile.done) tile = tiles.next();
    scope.postMessage(tile.value, [tile.value.buffer]);
  } catch {
    scope.postMessage('failed', []);
  }
});
scope.postMessage('ready', []);
