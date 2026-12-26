import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

import { ignoreInClosingMenu } from './menuStyles';

interface Submenu {
  /** For the Radix `Sub`. */
  rootProps: { open: boolean; onOpenChange: (open: boolean) => void };
  /** For its `SubContent`. */
  contentProps: { onEscapeKeyDown: (event: KeyboardEvent) => void; ref: RefObject<HTMLDivElement> };
}

let pendingSubmenuLabel: string | null = null;

/** Ask the next menu that mounts a submenu with this label to open it right away (e.g. Image ▸ Light and Color… → Filter ▸ Light). */
export function openSubmenuOnNextMenu(label: string): void {
  pendingSubmenuLabel = label;
}

/**
 * One submenu's open state, so Escape closes that submenu and returns to the row that opened it. Radix closes the
 * whole menu on Escape from any depth, and offers no way to close one level short of owning `open`.
 */
export function useSubmenu(label?: string): Submenu {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!label || pendingSubmenuLabel !== label) return;
    const frame = window.requestAnimationFrame(() => {
      if (pendingSubmenuLabel !== label) return;
      pendingSubmenuLabel = null;
      setOpen(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [label]);
  const ref = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const onEscapeKeyDown = useCallback((event: KeyboardEvent) => {
    // A closing submenu is still the top layer while it fades, so it hears a second quick Escape first: that one is
    // left to Radix, which closes the whole menu.
    if (!openRef.current) return;
    openRef.current = false;
    event.preventDefault();
    const content = ref.current;
    // Radix names a submenu by its trigger's id.
    const triggerId = content?.getAttribute('aria-labelledby');
    if (triggerId) content?.ownerDocument.getElementById(triggerId)?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  return { contentProps: { onEscapeKeyDown, ref }, rootProps: { onOpenChange: setOpen, open } };
}

/** Spare room above and below the submenu's corners, for a hand that does not draw straight lines. */
const AIM_BLEED_PX = 16;
/** A pointer that rests on a row this long meant that row. */
const AIM_REST_MS = 180;
const AIM_SAMPLES = 4;
/** The last few places the pointer was over a menu row. There is one pointer, so one trail serves every menu. */
let trail: { x: number; y: number }[] = [];
let rest: ReturnType<typeof setTimeout> | undefined;

/** True while the pointer, crossing other rows of the menu, is on its way to the submenu that is open. */
function aimsAtSubmenu(row: Element, x: number, y: number): boolean {
  const opener = row.closest('[role="menu"]')?.querySelector('[aria-haspopup="menu"][data-state="open"]');
  const submenu = opener && opener !== row ? row.ownerDocument.getElementById(opener.getAttribute('aria-controls') ?? '') : null;
  const from = trail[0];
  if (!submenu || !from) return false;
  const box = submenu.getBoundingClientRect();
  const edge = box.left >= from.x ? box.left : box.right;
  const along = (x - from.x) / (edge - from.x || 1);
  if (along <= 0) return false;
  const top = from.y + (box.top - AIM_BLEED_PX - from.y) * along;
  const bottom = from.y + (box.bottom + AIM_BLEED_PX - from.y) * along;
  return y >= top && y <= bottom;
}

function onRowPointer(event: PointerEvent<HTMLElement>): void {
  ignoreInClosingMenu(event);
  clearTimeout(rest);
  if (event.pointerType !== 'mouse') return;
  const row = event.currentTarget;
  if (aimsAtSubmenu(row, event.clientX, event.clientY)) {
    // Radix skips its own handler, so the row does not take focus and the submenu stays. Its own allowance for this
    // ends 300 ms after the pointer leaves the opener, sooner than an unhurried hand arrives.
    event.preventDefault();
    if (event.type === 'pointermove') rest = setTimeout(() => { if (row.isConnected && row.matches(':hover')) row.focus({ preventScroll: true }); }, AIM_REST_MS);
  }
  trail = [...trail.slice(1 - AIM_SAMPLES), { x: event.clientX, y: event.clientY }];
}

/** For every row of a menu that has submenus: a diagonal move toward an open submenu does not close it. */
export const SUBMENU_AIM_ROW_PROPS = { onPointerLeave: onRowPointer, onPointerMove: onRowPointer } as const;
