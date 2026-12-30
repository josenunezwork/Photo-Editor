/** `coverAt` in a worker of its own: for a photo of 24 megapixels it takes a third of a second, and the window does not wait for it. */
import { coverAt } from './coverAt';

export async function coverAside(...asked: Parameters<typeof coverAt>): Promise<Uint8Array> {
  if (typeof Worker !== 'function') return coverAt(...asked);
  const worker = new Worker(new URL('./cover.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<Uint8Array>((resolve) => {
      // One that does not start did nothing yet: the page does the work.
      worker.onerror = (event) => { event.preventDefault(); resolve(coverAt(...asked)); };
      worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => { resolve(data); };
      worker.postMessage(asked);
    });
  } finally { worker.terminate(); }
}
