import { withRowsOfOtherWindows } from '@/lib/platform/storedList';
import { MAX_BRUSH_TIP_EDGE } from '@/tools/paint/brushTip';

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

/** The tips as this window last read or stored them, which tells its own deletions from another window's new tips. */
let seenTipIds: readonly string[] = [];

export function loadBrushTipLibrary(storage: BrushTipStorage | null = browserStorage()): StoredBrushTip[] {
  seenTipIds = [];
  if (!storage) return [];
  try {
    const raw = storage.getItem(BRUSH_TIP_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    const tips = Array.isArray(parsed) ? normalizeStoredBrushTips(parsed) : [];
    seenTipIds = tips.map(tip => tip.id);
    return tips;
  } catch {
    return [];
  }
}

export function persistBrushTipLibrary(tips: readonly StoredBrushTip[], storage: BrushTipStorage | null = browserStorage()): boolean {
  if (!storage) return true;
  try {
    // Rows this version cannot read stay stored, and a value that is no list is not written over: a newer version made them.
    const stored = JSON.parse(storage.getItem(BRUSH_TIP_LIBRARY_STORAGE_KEY) ?? '[]') as unknown;
    if (!Array.isArray(stored)) return false;
    const next = normalizeStoredBrushTips(tips);
    const merged = withRowsOfOtherWindows(next, normalizeStoredBrushTips(stored), seenTipIds, tip => tip.id);
    storage.setItem(BRUSH_TIP_LIBRARY_STORAGE_KEY, JSON.stringify([...merged, ...stored.filter((row) => !isStoredBrushTip(row))]));
    seenTipIds = next.map(tip => tip.id);
    return true;
  } catch {
    return false;
  }
}

