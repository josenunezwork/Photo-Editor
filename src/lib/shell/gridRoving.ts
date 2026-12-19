/**
 * Pure 2D grid roving-focus math and DOM column-count inference for responsive
 * card and swatch grids. Each grid stays one Tab stop while Arrow keys, Home,
 * and End move focus cleanly across rows and columns.
 */

export type GridRovingKey =
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'ArrowUp'
  | 'ArrowDown'
  | 'Home'
  | 'End';

/**
 * Computes the next item index in a 2D row-major grid for Arrow keys, Home, and
 * End, clamping cleanly at the grid edges (and landing on the final item when
 * pressing ArrowDown into a shorter last row). Returns `null` for unhandled
 * keys or an empty grid.
 */
export function nextGridIndex(
  key: string,
  index: number,
  count: number,
  columns: number,
): number | null {
  if (count <= 0) return null;

  const cols = Math.max(1, Math.floor(Number.isFinite(columns) ? columns : 1));
  const current = Math.max(0, Math.min(count - 1, Math.floor(index)));
  const lastIndex = count - 1;

  switch (key) {
    case 'ArrowLeft':
      return Math.max(0, current - 1);
    case 'ArrowRight':
      return Math.min(lastIndex, current + 1);
    case 'ArrowUp':
      return current >= cols ? current - cols : current;
    case 'ArrowDown': {
      if (current + cols <= lastIndex) return current + cols;
      const currentRow = Math.floor(current / cols);
      const lastRow = Math.floor(lastIndex / cols);
      return currentRow < lastRow ? lastIndex : current;
    }
    case 'Home':
      return 0;
    case 'End':
      return lastIndex;
    default:
      return null;
  }
}

/**
 * Infers the visual column count of a row-major grid from sibling elements'
 * vertical offsets (`offsetTop`, falling back to `getBoundingClientRect().top`).
 * When elements have no measured layout (such as unmocked jsdom where offsets
 * and widths are all zero), returns `fallbackColumns`.
 */
export function inferGridColumns(
  elements: readonly (HTMLElement | null | undefined)[],
  fallbackColumns = 1,
): number {
  const fallback = Math.max(1, Math.floor(Number.isFinite(fallbackColumns) ? fallbackColumns : 1));
  const items = elements.filter((element): element is HTMLElement => element != null);
  if (items.length === 0) return fallback;
  if (items.length === 1) return 1;

  const firstOffsetTop = items[0]!.offsetTop;
  for (let i = 1; i < items.length; i += 1) {
    if (Math.abs(items[i]!.offsetTop - firstOffsetTop) > 1) {
      return i;
    }
  }

  const firstRect = items[0]!.getBoundingClientRect();
  for (let i = 1; i < items.length; i += 1) {
    const rect = items[i]!.getBoundingClientRect();
    if (Math.abs(rect.top - firstRect.top) > 1) {
      return i;
    }
  }

  // Real browser with all items on a single row: all items sit in row 0.
  if (items[0]!.offsetWidth > 0 || firstRect.width > 0) {
    return items.length;
  }

  return fallback;
}

/**
 * Convenience wrapper around `inferGridColumns` for a CSS grid container whose
 * direct children (or elements matching `itemSelector`) are the grid cells.
 */
export function inferGridColumnsFromContainer(
  container: HTMLElement | null,
  itemSelector?: string,
  fallbackColumns = 1,
): number {
  if (!container) {
    return Math.max(1, Math.floor(Number.isFinite(fallbackColumns) ? fallbackColumns : 1));
  }
  const elements = itemSelector
    ? Array.from(container.querySelectorAll<HTMLElement>(itemSelector))
    : Array.from(container.children).filter((child): child is HTMLElement => child instanceof HTMLElement);
  return inferGridColumns(elements, fallbackColumns);
}
