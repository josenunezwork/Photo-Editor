import { useEffect, useMemo, useSyncExternalStore } from 'react';

import type { DropdownItem } from '@/ui/primitives/Dropdown';

type MenuIcons = typeof import('./menuIcons').MENU_ICONS;

/** The menus that lead with pictures. View and Window are lists of ticks, and a tick column says more there. */
const ICON_MENUS: ReadonlySet<string> = new Set(['File', 'Edit', 'Image', 'Layer', 'Select', 'Filter']);

let icons: MenuIcons | null = null;
let loading = false;
const listeners = new Set<() => void>();

/** Fetched when the pointer first reaches the bar, so start-up does not pay for them. Until then the rows keep the empty slot. */
function prepare(): void {
  if (icons || loading) return;
  loading = true;
  void import('./menuIcons').then((module) => {
    icons = module.MENU_ICONS;
    listeners.forEach((listener) => listener());
  }).catch(() => { loading = false; });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const read = (): MenuIcons | null => icons;

/** Holds the picture slot of a row that has none, so every label of the menu starts at one x. */
export const NO_MENU_ICON = ' ';

function withIcons(menu: string, items: DropdownItem[], loaded: MenuIcons | null): DropdownItem[] {
  return items.map((item) => (item.label === '-' ? item : {
    ...item,
    icon: item.icon ?? loaded?.[menu + '/' + (item.commandId ?? item.label)] ?? NO_MENU_ICON,
  }));
}

export function useMenuIcons(menu: string, items: DropdownItem[], open: boolean): { items: DropdownItem[]; prepare: () => void } {
  const loaded = useSyncExternalStore(subscribe, read, read);
  useEffect(() => { if (open) prepare(); }, [open]);
  const rows = useMemo(() => (ICON_MENUS.has(menu) ? withIcons(menu, items, loaded) : items), [items, loaded, menu]);
  return { items: rows, prepare };
}
