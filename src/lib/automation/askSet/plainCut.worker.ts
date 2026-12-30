/** The cut along a plain ground in a worker of its own. Other side: `plainAside.ts`. */
import { cutOnPlainGround } from './plainCut';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker;
self.onmessage = ({ data }: MessageEvent<Parameters<typeof cutOnPlainGround>>) => {
  const one = cutOnPlainGround(...data);
  scope.postMessage(one, one ? [one.cover.buffer, one.made.pixels.data.buffer] : []);
};
