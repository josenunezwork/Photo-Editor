import { playPush } from '@/lib/hand/playPush';
import type { HandPushAnswer, HandPushAsk } from './handWorkerProtocol';

/** Moves an edge beside the page so `hand.worker` stays free of `playPush.ts` and `straightLines.ts`. */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<HandPushAsk>) => void) | null;
  postMessage: (message: HandPushAnswer, transfer?: Transferable[]) => void;
};

scope.onmessage = ({ data }) => {
  try {
    const done = playPush(data);
    const pixels = done.patch?.data;
    const transfer = pixels && pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength && pixels.buffer instanceof ArrayBuffer
      ? [pixels.buffer]
      : [];
    scope.postMessage({ done }, transfer);
  } catch {
    scope.postMessage({ done: null });
  }
};
