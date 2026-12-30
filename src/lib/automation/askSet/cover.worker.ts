/** `coverAt` away from the window. Page side: `coverAside.ts`. */
import { coverAt } from './coverAt';

const scope = self as unknown as Worker;
self.onmessage = ({ data: [mask, size] }: MessageEvent<Parameters<typeof coverAt>>) => { const cover = coverAt(mask, size); scope.postMessage(cover, [cover.buffer]); };
