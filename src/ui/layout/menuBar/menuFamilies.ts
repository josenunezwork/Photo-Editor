import type { DropdownItem } from '@/ui/primitives/Dropdown';

const isRule = (item: DropdownItem): boolean => item.label === '-';

function allRefused(rows: readonly DropdownItem[]): boolean {
  const commands = rows.filter((row) => !isRule(row));
  return commands.length > 0 && commands.every((row) => row.disabled || (row.children !== undefined && allRefused(row.children)));
}

/** Spread into a submenu row: when nothing in it can run, the row itself is refused and says why. */
export function refusedWhole(rows: readonly DropdownItem[], reason: string | undefined): Partial<DropdownItem> {
  return allRefused(rows) ? { disabled: true, ...(reason ? { disabledReason: reason } : {}) } : {};
}

/**
 * Rows that belong together and lie open in the menu while any of them can run. When none can, one row stands for
 * them and says why. Its commands stay its children, so the palette and automation still register every one.
 */
export function menuFamily(label: string, rows: DropdownItem[], reason: string | undefined): DropdownItem[] {
  return allRefused(rows) ? [{ label, children: rows, ...refusedWhole(rows, reason) }] : rows;
}

/**
 * A submenu whose rows are all refused for one and the same reason is refused itself. With differing reasons it still
 * opens, because no single sentence would be true of every row. A ticked row is state worth reading, not a refusal.
 */
export function foldRefusedSubmenu(item: DropdownItem): DropdownItem {
  const rows = item.children?.filter((row) => !isRule(row));
  if (!rows?.length || item.disabled || rows.some((row) => row.checked)) return item;
  const reason = rows[0]!.disabledReason;
  return reason && rows.every((row) => row.disabled && row.disabledReason === reason)
    ? { ...item, disabled: true, disabledReason: reason }
    : item;
}
