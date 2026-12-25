/** The tips last picked, newest first; the round tip, which has no id of its own, goes by `round`. */
const RECENT_BRUSH_TIPS_KEY = 'gimpshop.recentBrushTips.v1';
const MAX_RECENT_BRUSH_TIPS = 4;
export const ROUND_TIP_ID = 'round';

function firstFew(ids: readonly string[]): string[] {
  return [...new Set(ids)].slice(0, MAX_RECENT_BRUSH_TIPS);
}

/** The `localStorage` getter itself throws when site data is blocked, so it is read inside the try. */
export function loadRecentBrushTips(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_BRUSH_TIPS_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? firstFew(parsed.filter((id): id is string => typeof id === 'string')) : [];
  } catch {
    return [];
  }
}

export function rememberBrushTip(id: string): void {
  try {
    window.localStorage.setItem(RECENT_BRUSH_TIPS_KEY, JSON.stringify(firstFew([id, ...loadRecentBrushTips()])));
  } catch {
    // The order is a convenience; picking a tip never fails over it.
  }
}

/** The rows with the recent ones first, the rest in their own order. */
export function recentTipsFirst<Row extends { readonly id: string }>(rows: readonly Row[], recent: readonly string[]): Row[] {
  const rank = (row: Row) => (recent.includes(row.id) ? recent.indexOf(row.id) : recent.length);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
