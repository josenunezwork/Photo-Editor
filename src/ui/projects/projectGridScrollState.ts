import { storeText } from '@/lib/platform/storedList';
export const PROJECT_GRID_VIEW_STORAGE_PREFIX = 'gimpshop.projectGrid.v1:';

/** Up to here only the page's head has moved away (stage row, status band, half a row of photos): nobody scrolled to a place. */
const HEAD_ONLY_SCROLL = 240;
/** The project last left by opening one of its photos. In memory only: a new visit to the app starts without it. */
let leftForPhoto: string | null = null;

export function rememberLeftForPhoto(projectId: string | null): void {
  leftForPhoto = projectId;
}

/** Back from a photo the page stands exactly where it was; on any other arrival a small scroll does not hide its head. */
export function arrivalScrollTop(projectId: string, saved: unknown): number {
  if (typeof saved !== 'number' || !Number.isFinite(saved)) return 0;
  return leftForPhoto !== projectId && saved < HEAD_ONLY_SCROLL ? 0 : Math.max(0, saved);
}

/**
 * Boot-safe read of the saved grid scroll offset without importing the full
 * project grid query or library models into the startup bundle.
 */
export function readProjectGridScrollTop(projectId: string): number {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + projectId) ?? 'null');
    if (!value || typeof value !== 'object') return 0;
    return arrivalScrollTop(projectId, (value as Record<string, unknown>).scrollTop);
  } catch {
    return 0;
  }
}

/**
 * Boot-safe update of only the saved grid scroll offset, preserving every
 * other persisted grid view field so ProjectDetail restores them unchanged.
 */
export function writeProjectGridScrollTop(projectId: string, scrollTop: number): void {
  if (!Number.isFinite(scrollTop)) return;
  try {
    const key = PROJECT_GRID_VIEW_STORAGE_PREFIX + projectId;
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    const existing = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    storeText(key, JSON.stringify({ ...existing, scrollTop: Math.max(0, scrollTop) }));
  } catch {
    // Browsing remains available when the local preference quota is full.
  }
}
