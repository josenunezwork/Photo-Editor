/**
 * How every menu looks and where it may open: the menu bar, right-click menus, "⋯" and More menus, and their
 * submenus. A menu adds only its own width; a second recipe beside this one is how the family came apart before.
 */

/**
 * A menu slides out of the edge it hangs from and fades on leaving. From the keyboard it is there at once
 * (`data-mo-keys`, index.css); `data-menu-still` is a menu that takes over from the one beside it
 * (`takeOverFromMenu`). Its duration is cut rather than its animation: Radix unmounts a closing menu on the end event.
 */
export const MENU_MOTION_CLASS = 'data-[side=bottom]:[--mo-from:0_calc(var(--motion-distance)*-1)] data-[side=top]:[--mo-from:0_var(--motion-distance)] data-[side=right]:[--mo-from:calc(var(--motion-distance)*-1)_0] data-[side=left]:[--mo-from:var(--motion-distance)_0] data-[state=open]:animate-[mo-menu_var(--mo-enter)_var(--ease-out)] data-[state=closed]:animate-[fade-out_var(--mo-exit)_var(--ease-in)] data-[menu-still]:![animation-duration:0.01ms]';

// Opaque: glass over a photo put a coloured cast behind the words.
// The height cap reads Radix's popper variable, which the dropdown and the context menu both set, so one class serves
// both. It is the space that really exists beside the anchor: a 100vh cap lets the last rows fall below the window.
export const MENU_SURFACE_CLASS = 'z-dialog max-h-[var(--radix-popper-available-height,calc(100vh-24px))] max-w-[min(20rem,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-panel-raised p-1 text-[12px] text-primary shadow-floating ' + MENU_MOTION_CLASS;

// `group` lets a row dim its label and chord while a reason written in the row keeps full contrast: dimming the whole
// row left the explanation the least legible thing in the menu (2.74:1).
// It changes at once: a wash that eased left a trail of half-lit rows behind a pointer sweeping down the menu.
// The highlight is translucent: in Dark `bg-hover` is the menu's own colour, so a highlighted row showed no fill at all.
export const MENU_ROW_CLASS = 'focus-ring group flex min-h-7 cursor-default select-none items-center justify-between gap-4 rounded-inner px-2 py-1 text-secondary outline-none !transition-none aria-checked:text-primary data-[disabled]:cursor-not-allowed data-[highlighted]:bg-control-fill-hover data-[highlighted]:text-primary data-[state=open]:bg-control-fill-hover data-[state=open]:text-primary [@media(pointer:coarse)]:min-h-11';

// The same row with the danger hue. The label uses `--ai-error-raised`, the text-grade danger (4.71:1
// on the dark raised menu, 6.2:1 on light; plain `--danger` is 3.4:1 on dark), over a
// `--danger-surface` highlight that keeps 5.12:1 (dark) and 4.74:1 (light).
export const MENU_ROW_DANGER_CLASS = MENU_ROW_CLASS
  .replace('text-secondary', 'text-ai-error-raised')
  .replace('data-[highlighted]:bg-control-fill-hover', 'data-[highlighted]:bg-danger-surface')
  .replace('data-[highlighted]:text-primary', 'data-[highlighted]:text-ai-error-raised');

/** On the label and the chord of a row, which dim when the row is unavailable. */
export const MENU_ROW_DIM_CLASS = 'group-data-[disabled]:opacity-dim';

/** On the whole row instead, where no reason is written inside it. */
export const MENU_ROW_DIM_ALL_CLASS = 'data-[disabled]:opacity-dim';

/** For a row that leads with an icon: the icon and the label sit together at the start. */
export const MENU_ROW_ICON_CLASS = '!justify-start !gap-2';

/** For a row with a second line under its label. */
export const MENU_ROW_STACKED_CLASS = 'flex-col !items-start !justify-center !gap-0';

export const MENU_SEPARATOR_CLASS = 'mx-2 my-1 h-px bg-hairline';

export const MENU_GROUP_LABEL_CLASS = 'px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted';

/** A key cap: right-aligned, in the chord glyphs of the Keyboard Shortcuts sheet. */
export const MENU_KEYS_CLASS = 'numeric ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-sm bg-control-fill px-1 text-[11px] text-secondary ' + MENU_ROW_DIM_CLASS;

/**
 * For a root menu's `ref`: opened while another root menu is up (the pointer crossing the menu bar), it takes that
 * one's place with no motion, and the old one goes in the same frame instead of fading beside it.
 */
export function takeOverFromMenu(node: HTMLElement): void {
  for (const other of node.ownerDocument.querySelectorAll<HTMLElement>('[data-menu-root]')) {
    if (other === node) continue;
    other.dataset.menuStill = '';
    node.dataset.menuStill = '';
  }
}

/** Leaves room for the 24 px status bar at the bottom of the editor window. */
export const POPOVER_COLLISION_PADDING = { top: 8, right: 8, bottom: 32, left: 8 } as const;

export const MENU_PLACEMENT = { collisionPadding: POPOVER_COLLISION_PADDING } as const;

/** `alignOffset` undoes the submenu's own padding, so its first row sits level with the row that opened it. */
export const SUBMENU_PLACEMENT = { alignOffset: -4, collisionPadding: POPOVER_COLLISION_PADDING, sideOffset: 2 } as const;

/**
 * For a row that cannot run now and can say why. Radix's own `disabled` drops a row out of the arrow keys and
 * type-ahead, which leaves the reason to the pointer alone; this row keeps focus, and the caller refuses its select.
 */
export const REFUSED_ROW_PROPS = { 'aria-disabled': true, 'data-disabled': '' } as const;

/**
 * A closing menu stays mounted while it fades. Radix still answers the pointer leaving a row there by focusing the
 * menu, which takes focus from the field the chosen command has just opened; when the menu then goes, focus is lost.
 * Put these on every row of a menu whose commands place focus themselves.
 */
export function ignoreInClosingMenu(event: { readonly currentTarget: Element; preventDefault: () => void }): void {
  if (event.currentTarget.closest('[role="menu"]')?.getAttribute('data-state') === 'closed') event.preventDefault();
}
export const CLOSING_ROW_PROPS = { onPointerLeave: ignoreInClosingMenu, onPointerMove: ignoreInClosingMenu } as const;
