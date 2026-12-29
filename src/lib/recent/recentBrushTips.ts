import { firstTexts, storedRows, textRow } from '@/lib/platform/storedList';

/** The tips last picked, newest first; the round tip, which has no id of its own, goes by `round`. */
const RECENT_BRUSH_TIPS_KEY = 'gimpshop.recentBrushTips.v1';
const MAX_RECENT_BRUSH_TIPS = 4;
export const ROUND_TIP_ID = 'round';

const recent = storedRows({ key: RECENT_BRUSH_TIPS_KEY, row: textRow, tidy: firstTexts(MAX_RECENT_BRUSH_TIPS) });

export const loadRecentBrushTips = (): string[] => [...recent.read()];

export function rememberBrushTip(id: string): void { recent.change(ids => [id, ...ids]); }

/** The rows with the recent ones first, the rest in their own order. */
export function recentTipsFirst<Row extends { readonly id: string }>(rows: readonly Row[], recent: readonly string[]): Row[] {
  const rank = (row: Row) => (recent.includes(row.id) ? recent.indexOf(row.id) : recent.length);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
