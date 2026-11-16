import { useEditorStore } from '@/state/editorStore';

type PreviewPixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

/**
 * Reads a GPU-downscaled sample when the compositor resource bridge is attached,
 * falling back to full merged pixels only in headless/mock test harnesses.
 */
export function sampleAskPhotoPreviewPixels(
  fallback: ((maxEdge?: number) => PreviewPixels | null) | undefined,
  maxSide = 480,
): PreviewPixels | null {
  return useEditorStore.getState().resourceBridge?.captureCompositeSample(maxSide) ?? fallback?.(maxSide) ?? null;
}

export async function sampleAskPhotoPreviewPixelsAsync(
  fallback: ((maxEdge?: number) => PreviewPixels | null) | undefined,
  maxSide = 480,
  signal?: AbortSignal,
): Promise<PreviewPixels | null> {
  const bridge = useEditorStore.getState().resourceBridge;
  if (bridge?.captureCompositeSampleAsync) {
    return (await bridge.captureCompositeSampleAsync(maxSide, signal)) ?? fallback?.(maxSide) ?? null;
  }
  return bridge?.captureCompositeSample(maxSide) ?? fallback?.(maxSide) ?? null;
}

/**
 * A small picture of the open photo for the Ask panel, so a request is written while looking at what it is about.
 * Display only: the pixels come from an on-device composite sample, are scaled down in the browser, and go nowhere else.
 */
export function createAskPhotoPreviewUrl(pixels: PreviewPixels | null, maxSide = 480): string | null {
  if (!pixels || pixels.width < 1 || pixels.height < 1 || pixels.data.length !== pixels.width * pixels.height * 4 || typeof document === 'undefined') return null;
  try {
    const full = document.createElement('canvas');
    full.width = pixels.width; full.height = pixels.height;
    const fullContext = full.getContext('2d');
    if (!fullContext) return null;
    const clamped = new Uint8ClampedArray(pixels.data.length);
    clamped.set(pixels.data);
    fullContext.putImageData(new ImageData(clamped, pixels.width, pixels.height), 0, 0);
    const scale = Math.min(1, maxSide / Math.max(pixels.width, pixels.height));
    if (scale >= 1) return full.toDataURL('image/png');
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(pixels.width * scale)); small.height = Math.max(1, Math.round(pixels.height * scale));
    const smallContext = small.getContext('2d');
    if (!smallContext) return null;
    smallContext.imageSmoothingQuality = 'high';
    smallContext.drawImage(full, 0, 0, small.width, small.height);
    return small.toDataURL('image/png');
  } catch { return null; }
}
