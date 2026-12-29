import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { storedRows } from '@/lib/platform/storedList';

export interface RecentCanvasSize { readonly dpi: number; readonly height: number; readonly width: number }

/** One row of the New Canvas dialog. */
export const MAX_RECENT_CANVAS_SIZES = 5;
const RECENT_CANVAS_SIZES_KEY = 'gimpshop.recentCanvasSizes.v1';

function readSize(entry: unknown): RecentCanvasSize | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const { dpi, height, width } = entry as Record<string, unknown>;
  const isWhole = (value: unknown, most: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= most;
  return isWhole(width, MAX_PROJECT_DIMENSION) && isWhole(height, MAX_PROJECT_DIMENSION) && isWhole(dpi, 1200) ? { dpi, height, width } : null;
}

/** The sizes canvases were last made at, newest first. The `localStorage` getter itself throws when site data is blocked. */
const recent = storedRows<RecentCanvasSize>({ key: RECENT_CANVAS_SIZES_KEY, row: readSize, tidy: sizes => sizes.slice(0, MAX_RECENT_CANVAS_SIZES) });

export const loadRecentCanvasSizes = (): RecentCanvasSize[] => [...recent.read()];

export function rememberCanvasSize(size: RecentCanvasSize): void {
  const kept = readSize({ dpi: Math.round(size.dpi), height: Math.round(size.height), width: Math.round(size.width) });
  if (kept) recent.change(sizes => [kept, ...sizes.filter((one) => one.width !== kept.width || one.height !== kept.height || one.dpi !== kept.dpi)]);
}
