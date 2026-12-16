import { preparePixels, type PixelPreparation } from './pixelPreparation';

/** Whole-buffer byte results are handed back by transfer instead of a structured clone of tens of MiB. */
function replyTransfer(result: unknown): Transferable[] {
  const owned = (value: unknown): value is Uint8Array<ArrayBuffer> => value instanceof Uint8Array && value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && value.byteLength > 0;
  if (owned(result)) return [result.buffer];
  const png = (result as { pngBytes?: unknown } | null)?.pngBytes;
  return owned(png) ? [png.buffer] : [];
}

self.onmessage = async (event: MessageEvent<{ id: number; input: PixelPreparation }>) => {
  const { id, input } = event.data;
  try {
    const result = await preparePixels(input);
    self.postMessage({ id, result }, { transfer: replyTransfer(result) });
  }
  catch { self.postMessage({ id, error: true }); }
};
