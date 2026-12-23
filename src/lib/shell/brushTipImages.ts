import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import type { StoredBrushTip } from '@/lib/shell/brushTipLibrary';
import { type BrushTip, decodeTipFromImageData, MAX_BRUSH_TIP_EDGE, MAX_BRUSH_TIP_SOURCE_EDGE } from '@/tools/paint/brushTip';

function assertTipSize({ width, height }: { width: number; height: number }): void {
  if (width > MAX_BRUSH_TIP_SOURCE_EDGE || height > MAX_BRUSH_TIP_SOURCE_EDGE) {
    throw new Error('Brush tip images must be 4096 × 4096 pixels or smaller.');
  }
}

function canvasForBitmap(bitmap: ImageBitmap): OffscreenCanvas {
  assertTipSize(bitmap);
  const scale = Math.min(1, MAX_BRUSH_TIP_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not decode the brush tip image.');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function tipFromCanvas(canvas: OffscreenCanvas, id: string, name: string): BrushTip {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not read the brush tip image.');
  return decodeTipFromImageData(context.getImageData(0, 0, canvas.width, canvas.height), { id, name });
}

export async function decodeBrushTipPngFile(file: File, id: string, name: string): Promise<{ stored: StoredBrushTip; tip: BrushTip }> {
  if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) throw new Error('Choose a PNG image for the brush tip.');
  const declared = await probeImageMetadataDimensionsFast(file);
  if (declared) assertTipSize(declared);
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = canvasForBitmap(bitmap);
    const normalizedName = name.trim().slice(0, 80) || 'Imported Tip';
    const tip = tipFromCanvas(canvas, id, normalizedName);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not encode the brush tip for local storage.'));
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not encode the brush tip for local storage.'));
      reader.readAsDataURL(blob);
    });
    return { stored: { id, name: normalizedName, width: tip.width, height: tip.height, dataUrl }, tip };
  } finally {
    bitmap.close();
  }
}

// The shipped CSP is `connect-src 'self'` (STANDALONE_CONNECT_SOURCES in
// src/lib/security/cspPolicy.ts), and connect-src governs `fetch()` of a `data:`
// URL too — so fetching our own stored data URL is refused in every built
// artifact while working in dev, where Vite injects no policy. Decode the base64
// in-document instead, the idiom the repo already uses in
// src/lib/automation/recipe/sourceImage.ts.
function blobFromBrushTipDataUrl(dataUrl: string): Blob {
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex < 0) throw new Error('This browser could not decode the brush tip image.');
  let binary = '';
  try {
    binary = atob(dataUrl.slice(commaIndex + 1).replace(/\s+/g, ''));
  } catch {
    throw new Error('This browser could not decode the brush tip image.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: 'image/png' });
}

export async function decodeStoredBrushTip(stored: StoredBrushTip): Promise<BrushTip> {
  const bitmap = await createImageBitmap(blobFromBrushTipDataUrl(stored.dataUrl));
  try {
    return tipFromCanvas(canvasForBitmap(bitmap), stored.id, stored.name);
  } finally {
    bitmap.close();
  }
}
