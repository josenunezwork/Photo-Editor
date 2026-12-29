import { storedRows } from '@/lib/platform/storedList';
import { MAX_BRUSH_TIP_EDGE } from '@/tools/paint/brushTip';

export const MAX_CUSTOM_BRUSH_TIPS = 24;
export const BRUSH_TIP_LIBRARY_STORAGE_KEY = 'gimpshop.brushTips.v1';

export interface StoredBrushTip { id: string; name: string; width: number; height: number; dataUrl: string }
function isStoredBrushTip(value: unknown): value is StoredBrushTip {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && record.id.startsWith('custom:')
    && typeof record.name === 'string' && record.name.trim().length > 0
    && typeof record.width === 'number' && Number.isInteger(record.width) && record.width > 0 && record.width <= MAX_BRUSH_TIP_EDGE
    && typeof record.height === 'number' && Number.isInteger(record.height) && record.height > 0 && record.height <= MAX_BRUSH_TIP_EDGE
    && typeof record.dataUrl === 'string' && record.dataUrl.startsWith('data:image/png;base64,');
}

function normalizeStoredBrushTips(values: readonly unknown[]): StoredBrushTip[] {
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

/** The person's own brush tips. A refused change is not kept; whoever made it says so. */
export const brushTipLibrary = storedRows<StoredBrushTip>({
  key: BRUSH_TIP_LIBRARY_STORAGE_KEY, strict: true, tidy: normalizeStoredBrushTips,
  row: entry => isStoredBrushTip(entry) ? entry : null,
});
