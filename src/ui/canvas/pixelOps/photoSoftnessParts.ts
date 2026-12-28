import type { Compositor } from '@/engine/Compositor';
import type { PhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { chooseParts, type Size, type SmallCopy } from '@/lib/pixelOps/photoSoftnessSquares';
import type { Layer } from '@/model/Layer';
import type { PhotoSoftnessRequest } from './wholeLayerFilterWorkerProtocol';

/** Reads the parts in a worker: on the page, the grain of a photo alone held the window for five seconds. */
export async function readSoftnessInWorker(request: PhotoSoftnessRequest, signal: AbortSignal): Promise<PhotoSoftness | null> {
  const { createWholeLayerFilterWorker } = await import('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory');
  const worker = createWholeLayerFilterWorker('photo');
  try {
    return await new Promise((resolve) => {
      worker.addEventListener('message', ({ data }: MessageEvent<PhotoSoftness>) => { resolve(data); });
      worker.addEventListener('error', () => { resolve(null); });
      signal.addEventListener('abort', () => { resolve(null); }, { once: true });
      worker.postMessage(request);
    });
  } finally { worker.terminate(); }
}

/** Reads a photo by its own pixels, whatever else is in the document. */
export async function readLayerSoftness(renderer: Compositor, layer: Layer, size: Size, small: SmallCopy, signal: AbortSignal, read = readSoftnessInWorker): Promise<PhotoSoftness | null> {
  const { strongest, spread } = chooseParts(size, small);
  const parts = (await Promise.all([...strongest, ...spread].map((rect) => renderer.readLayerRegionPixelsSrgbAsync(layer, rect))))
    .flatMap((part) => (part ? [{ width: part.width, height: part.height, data: new Uint8ClampedArray(part.data.buffer as ArrayBuffer, part.data.byteOffset, part.data.byteLength) }] : []));
  if (signal.aborted || parts.length < strongest.length + spread.length) return null;
  return read({ kind: 'read-softness', strongest: parts.slice(0, strongest.length), spread: parts.slice(strongest.length) }, signal);
}
