export const LOOK_GRID_COLUMNS = 2;

export interface LookGroup<Preset> {
  readonly id: 'favorites' | 'saved' | 'built-in';
  readonly presets: readonly Preset[];
}

/** Favorites first, then the person's own, then the built-in looks. Each look is listed once; empty groups are left out. */
export function groupLooks<Preset extends { readonly id: string }>(
  builtIn: readonly Preset[],
  saved: readonly Preset[],
  favorites: ReadonlySet<string>,
): LookGroup<Preset>[] {
  const starred = (preset: Preset) => favorites.has(preset.id);
  const groups: LookGroup<Preset>[] = [
    { id: 'favorites', presets: [...saved, ...builtIn].filter(starred) },
    { id: 'saved', presets: saved.filter(preset => !starred(preset)) },
    { id: 'built-in', presets: builtIn.filter(preset => !starred(preset)) },
  ];
  return groups.filter(group => group.presets.length > 0);
}

/**
 * The look an arrow, Home or End key moves to, by position across the groups in reading order. Up and Down keep the column
 * across a group's edge. Null means the key leaves the grid upwards, to the search field.
 */
export function nextLookIndex(groupSizes: readonly number[], index: number, key: string, columns = LOOK_GRID_COLUMNS): number | null {
  const total = groupSizes.reduce((sum, size) => sum + size, 0);
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  if (key === 'ArrowLeft') return Math.max(0, index - 1);
  if (key === 'ArrowRight') return Math.min(total - 1, index + 1);

  let start = 0;
  let group = 0;
  while (group < groupSizes.length - 1 && index >= start + groupSizes[group]!) start += groupSizes[group++]!;
  const size = groupSizes[group]!;
  const offset = index - start;
  const column = offset % columns;

  if (key === 'ArrowDown') {
    if (offset + columns < size) return index + columns;
    // A short last row still has a row below the one above it.
    if (Math.floor(offset / columns) < Math.floor((size - 1) / columns)) return start + size - 1;
    const below = groupSizes[group + 1];
    return below === undefined ? index : start + size + Math.min(column, below - 1);
  }
  if (key === 'ArrowUp') {
    if (offset >= columns) return index - columns;
    const above = groupSizes[group - 1];
    if (above === undefined) return null;
    const lastRow = Math.floor((above - 1) / columns) * columns;
    return start - above + Math.min(lastRow + column, above - 1);
  }
  return index;
}
