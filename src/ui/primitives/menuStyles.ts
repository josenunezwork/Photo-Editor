/**
 * How every menu looks and where it may open: the menu bar, right-click menus, "⋯" and More menus, and their
 * submenus. A menu adds only its own width; a second recipe beside this one is how the family came apart before.
 */

// Opaque: glass over a photo put a coloured cast behind the words.
// The height cap reads Radix's popper variable, which the dropdown and the context menu both set, so one class serves
// both. It is the space that really exists beside the anchor: a 100vh cap lets the last rows fall below the window.
export const MENU_SURFACE_CLASS = 'z-dialog max-h-[var(--radix-popper-available-height,calc(100vh-24px))] max-w-[min(320px,calc(100vw-24px))] origin-[var(--radix-popper-transform-origin)] overflow-y-auto rounded-floating border border-hairline bg-panel-raised p-1 text-[12px] text-primary shadow-floating data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out';

// `group` lets a row dim its label and chord while a reason written in the row keeps full contrast: dimming the whole
// row left the explanation the least legible thing in the menu (2.74:1).
// The highlight is translucent: in Dark `bg-hover` is the menu's own colour, so a highlighted row showed no fill at all.
export const MENU_ROW_CLASS = 'focus-ring group flex min-h-7 cursor-default select-none items-center justify-between gap-4 rounded-inner px-2 py-1 text-secondary outline-none transition-colors duration-150 ease-pro data-[disabled]:cursor-not-allowed data-[highlighted]:bg-control-fill-hover data-[highlighted]:text-primary data-[state=open]:bg-control-fill-hover data-[state=open]:text-primary [@media(pointer:coarse)]:min-h-11';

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

/** A key hint: right-aligned, in the chord glyphs of the Keyboard Shortcuts sheet. */
export const MENU_KEYS_CLASS = 'numeric ml-auto shrink-0 text-right text-[11px] text-secondary ' + MENU_ROW_DIM_CLASS;

export const MENU_PLACEMENT = { collisionPadding: 8 } as const;

/** `alignOffset` undoes the submenu's own padding, so its first row sits level with the row that opened it. */
export const SUBMENU_PLACEMENT = { alignOffset: -4, collisionPadding: 8, sideOffset: 2 } as const;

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
