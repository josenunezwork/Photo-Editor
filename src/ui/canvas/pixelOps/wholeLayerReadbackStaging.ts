import type { ReadbackPixels } from '@/engine/Compositor';

/** What the main thread keeps of a layer readback once its bytes belong to the filter worker. */
export interface StagedWholeLayerReadback {
  readonly width: number;
  readonly height: number;
  /** The readback's size, recorded before the transfer empties the readback's own view. */
  readonly byteLength: number;
  /** Covers its whole buffer, as the worker host's transfer requires. */
  readonly pixels: Uint8ClampedArray;
}

/**
 * Hands a full-layer readback to the filter worker without copying it. The
 * worker host transfers `pixels.buffer`, which detaches `readback.data`: the
 * caller must not read `readback.data` again and passes `original: null` to the
 * commit transaction, whose rollback is proven on the GPU against the backup.
 *
 * A duplicate kept "for rollback" was a main-thread copy of the whole layer
 * (48 MB at 12 MP, 192 MB at 48 MP) held for the length of the filter and
 * never read.
 */
export function stageWholeLayerReadbackForWorker(readback: ReadbackPixels): StagedWholeLayerReadback {
  const { data, width, height } = readback;
  const ownsWholeBuffer = data.buffer instanceof ArrayBuffer
    && data.byteOffset === 0
    && data.byteLength === data.buffer.byteLength;
  return {
    width,
    height,
    byteLength: data.byteLength,
    pixels: ownsWholeBuffer
      ? new Uint8ClampedArray(data.buffer as ArrayBuffer)
      // A view into a larger or shared buffer cannot be transferred as it is; copy just the view.
      : new Uint8ClampedArray(data),
  };
}
