/**
 * The one text-field look (dialog-language.md "Controls"): filled, no border, 32 px in a dialog and 28 px in a panel,
 * beside the 28 px number field and select. Written out whole because Tailwind scans source text.
 */
const TEXT_FIELD_BASE =
  'control-field focus-ring w-full min-w-0 rounded border-0 bg-control-fill text-primary transition-colors duration-150 ease-pro '
  + 'placeholder:text-muted hover:bg-control-fill-hover '
  + 'read-only:cursor-default read-only:opacity-70 read-only:hover:bg-control-fill '
  + 'disabled:cursor-default disabled:bg-[var(--button-disabled-fill)] disabled:text-[var(--button-disabled-text)] disabled:hover:bg-[var(--button-disabled-fill)] '
  + 'aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-inset aria-[invalid=true]:ring-danger '
  + '[@media(pointer:coarse)]:min-h-11 ';

export const TEXT_FIELD_CLASS = {
  dialog: TEXT_FIELD_BASE + 'h-8 px-2.5 text-[13px]',
  panel: TEXT_FIELD_BASE + 'h-7 px-2 text-[12px]',
} as const;

export type TextFieldSize = keyof typeof TEXT_FIELD_CLASS;
