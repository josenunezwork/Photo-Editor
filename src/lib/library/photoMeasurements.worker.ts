import { measurePhoto } from './photoMeasurements';

self.onmessage = async (event: MessageEvent<{ file: Blob; width: number; height: number }>) => {
  let bitmap: ImageBitmap | null = null;
  try {
    const { file, width, height } = event.data;
    const scale = Math.min(1, 768 / Math.max(width, height));
    bitmap = await createImageBitmap(file, { resizeWidth: Math.max(3, Math.round(width * scale)), resizeHeight: Math.max(3, Math.round(height * scale)), resizeQuality: 'high' });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Photo measurements are unavailable in this browser.');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    self.postMessage({ evidence: measurePhoto(pixels) });
  } catch { self.postMessage({ error: true }); }
  finally { bitmap?.close(); }
};
