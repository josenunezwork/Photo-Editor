/**
 * A small picture of the open photo for the Ask panel, so a request is written while looking at what it is about.
 * Display only: the pixels come from the same on-device readback the Color Range dialog uses, are scaled down in the
 * browser, and go nowhere else.
 */
export function createAskPhotoPreviewUrl(pixels: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }> | null, maxSide = 480): string | null {
  if (!pixels || pixels.width < 1 || pixels.height < 1 || pixels.data.length !== pixels.width * pixels.height * 4 || typeof document === 'undefined') return null;
  try {
    const full = document.createElement('canvas');
    full.width = pixels.width; full.height = pixels.height;
    const fullContext = full.getContext('2d');
    if (!fullContext) return null;
    fullContext.putImageData(new ImageData(new Uint8ClampedArray(pixels.data.buffer.slice(pixels.data.byteOffset, pixels.data.byteOffset + pixels.data.byteLength) as ArrayBuffer), pixels.width, pixels.height), 0, 0);
    const scale = Math.min(1, maxSide / Math.max(pixels.width, pixels.height));
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(pixels.width * scale)); small.height = Math.max(1, Math.round(pixels.height * scale));
    const smallContext = small.getContext('2d');
    if (!smallContext) return null;
    smallContext.imageSmoothingQuality = 'high';
    smallContext.drawImage(full, 0, 0, small.width, small.height);
    return small.toDataURL('image/png');
  } catch { return null; }
}
