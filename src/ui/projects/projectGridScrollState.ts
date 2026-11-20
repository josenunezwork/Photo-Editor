export const PROJECT_GRID_VIEW_STORAGE_PREFIX = 'gimpshop.projectGrid.v1:';

/**
 * Boot-safe read of the saved grid scroll offset without importing the full
 * project grid query or library models into the startup bundle.
 */
export function readProjectGridScrollTop(projectId: string): number {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PROJECT_GRID_VIEW_STORAGE_PREFIX + projectId) ?? 'null');
    if (!value || typeof value !== 'object') return 0;
    const saved = (value as Record<string, unknown>).scrollTop;
    return typeof saved === 'number' && Number.isFinite(saved) ? Math.max(0, saved) : 0;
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
    localStorage.setItem(key, JSON.stringify({ ...existing, scrollTop: Math.max(0, scrollTop) }));
  } catch {
    // Browsing remains available when the local preference quota is full.
  }
}
