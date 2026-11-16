import { preparePixels, type PixelPreparation } from './pixelPreparation';

self.onmessage = async (event: MessageEvent<{ id: number; input: PixelPreparation }>) => {
  const { id, input } = event.data;
  try { self.postMessage({ id, result: await preparePixels(input) }); }
  catch { self.postMessage({ id, error: true }); }
};
