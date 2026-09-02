import { decodeTipFromImageData, MAX_BRUSH_TIP_EDGE, MAX_BRUSH_TIP_SOURCE_EDGE, type BrushTip } from '@/tools/paint/brushTip';

export const MAX_CUSTOM_BRUSH_TIPS = 24;
export const BRUSH_TIP_LIBRARY_STORAGE_KEY = 'gimpshop.brushTips.v1';

export interface StoredBrushTip { id: string; name: string; width: number; height: number; dataUrl: string }
export interface BrushTipStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }

function browserStorage(): BrushTipStorage | null {
  return typeof window === 'undefined' ? null : window.localStorage;
}

function isStoredBrushTip(value: unknown): value is StoredBrushTip {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && record.id.startsWith('custom:')
    && typeof record.name === 'string' && record.name.trim().length > 0
    && typeof record.width === 'number' && Number.isInteger(record.width) && record.width > 0 && record.width <= MAX_BRUSH_TIP_EDGE
    && typeof record.height === 'number' && Number.isInteger(record.height) && record.height > 0 && record.height <= MAX_BRUSH_TIP_EDGE
    && typeof record.dataUrl === 'string' && record.dataUrl.startsWith('data:image/png;base64,');
}

export function normalizeStoredBrushTips(values: readonly unknown[]): StoredBrushTip[] {
  const seen = new Set<string>();
  const tips: StoredBrushTip[] = [];
  for (const value of values) {
    if (!isStoredBrushTip(value) || seen.has(value.id)) continue;
    seen.add(value.id);
    tips.push({ ...value, name: value.name.trim().slice(0, 80) });
    if (tips.length === MAX_CUSTOM_BRUSH_TIPS) break;
  }
  return tips;
}

export function loadBrushTipLibrary(storage: BrushTipStorage | null = browserStorage()): StoredBrushTip[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(BRUSH_TIP_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? normalizeStoredBrushTips(parsed) : [];
  } catch {
    return [];
  }
}

export function persistBrushTipLibrary(tips: readonly StoredBrushTip[], storage: BrushTipStorage | null = browserStorage()): boolean {
  if (!storage) return true;
  try {
    storage.setItem(BRUSH_TIP_LIBRARY_STORAGE_KEY, JSON.stringify(normalizeStoredBrushTips(tips)));
    return true;
  } catch {
    return false;
  }
}

function canvasForBitmap(bitmap: ImageBitmap): OffscreenCanvas {
  if (bitmap.width > MAX_BRUSH_TIP_SOURCE_EDGE || bitmap.height > MAX_BRUSH_TIP_SOURCE_EDGE) {
    throw new Error('Brush tip images must be 4096 × 4096 pixels or smaller.');
  }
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

export async function decodeStoredBrushTip(stored: StoredBrushTip): Promise<BrushTip> {
  const response = await fetch(stored.dataUrl);
  const bitmap = await createImageBitmap(await response.blob());
  try {
    return tipFromCanvas(canvasForBitmap(bitmap), stored.id, stored.name);
  } finally {
    bitmap.close();
  }
}
