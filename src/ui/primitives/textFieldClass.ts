/**
 * A field is always `:focus-visible`, even when clicked, so the 2 px keyboard ring shouted at every click into one. The
 * caret already says where the keys go: a hairline in the same ink is enough. More contrast keeps the full ring. A number
 * field takes it too.
 */
export const FIELD_FOCUS_CLASS = '[@media(prefers-contrast:no-preference)]:focus-visible:!outline-1 [@media(prefers-contrast:no-preference)]:focus-visible:!-outline-offset-1 focus-visible:bg-control-fill-hover '
  + 'aria-[invalid=true]:focus-visible:!outline-danger ';

/**
 * The one text-field look (docs/DESIGN_SYSTEM.md, Form controls): filled, no border, 32 px in a dialog and 28 px in a
 * panel, beside the 28 px number field and select. Written out whole because Tailwind scans source text.
 * `:read-only` also matches a disabled field, so its dimming is limited to an enabled one.
 */
const FIELD_FACE =
  FIELD_FOCUS_CLASS + 'control-field focus-ring min-w-0 rounded border-0 bg-control-fill text-primary transition-colors duration-150 ease-pro '
  + 'placeholder:text-muted hover:bg-control-fill-hover '
  + 'enabled:read-only:cursor-default enabled:read-only:opacity-70 enabled:read-only:hover:bg-control-fill '
  + 'disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)] '
  + 'aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-inset aria-[invalid=true]:ring-danger '
  + '[@media(pointer:coarse)]:min-h-11 ';

export type TextFieldSize = 'dialog' | 'panel';

/**
 * A field's words start 8 px in, as a Select's do, so a column of both has one left edge. The pixel under a dialog
 * field puts its words on the baseline of the Select beside it: a browser sets 13 px text half a pixel lower in an input.
 * This recipe takes its width from the call site (`w-24`, `flex-1`).
 */
export const FIELD_CLASS: Record<TextFieldSize, string> = {
  dialog: FIELD_FACE + 'h-8 px-2 pb-px text-[13px]',
  panel: FIELD_FACE + 'h-7 px-2 text-[12px]',
};

/** A one-line field as wide as its column. */
export const TEXT_FIELD_CLASS: Record<TextFieldSize, string> = {
  dialog: 'w-full ' + FIELD_CLASS.dialog,
  panel: 'w-full ' + FIELD_CLASS.panel,
};

/** Added to either for a figure: right-aligned digits that keep their width. */
export const FIELD_FIGURE_CLASS = ' numeric text-right tabular-nums';

/** Several lines, as wide as the column. The call site sets the minimum height and whether it resizes. */
export const TEXT_AREA_CLASS: Record<TextFieldSize, string> = {
  dialog: 'block w-full ' + FIELD_FACE + 'px-2 py-2 text-[13px] leading-5',
  panel: 'block w-full ' + FIELD_FACE + 'px-2 py-1.5 text-[12px] leading-[18px]',
};
