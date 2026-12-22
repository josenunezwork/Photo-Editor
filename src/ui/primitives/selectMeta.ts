export interface SelectMetaOption {
  label: string;
  value: string;
  /** Accessible name when it should differ from `label` (for example an ordinal plus the full name). */
  ariaLabel?: string;
}

export interface SelectMetaOptionGroup {
  label: string;
  options: SelectMetaOption[];
}

export const DEFAULT_SELECT_PREVIEW_DESCRIPTION =
  'Move through options to preview. Enter or Space applies. Esc restores.';

/** The chosen option's label, or undefined when no option has `value` (Radix then shows nothing). */
export function selectOptionLabel(
  value: string,
  options: SelectMetaOption[] = [],
  groups: SelectMetaOptionGroup[] = [],
): string | undefined {
  return (options.find((option) => option.value === value)
    ?? groups.flatMap((group) => group.options).find((option) => option.value === value))?.label;
}

/** Past this a trigger would claim room for a rare long name; the long one truncates or stretches on its own. */
export const SELECT_WIDEST_CHARACTERS = 16;

/** The longest option label, cut to `SELECT_WIDEST_CHARACTERS`: the width a trigger keeps whatever is chosen. */
export function selectWidestLabel(options: readonly SelectMetaOption[] = [], groups: readonly SelectMetaOptionGroup[] = []): string {
  let widest = '';
  for (const list of [options, ...groups.map((group) => group.options)]) {
    for (const option of list) if (option.label.length > widest.length) widest = option.label;
  }
  return widest.slice(0, SELECT_WIDEST_CHARACTERS);
}

export function selectDisplayLabel(
  value: string,
  options: SelectMetaOption[] = [],
  groups: SelectMetaOptionGroup[] = [],
): string {
  const flatMatch = options.find((option) => option.value === value);

  if (flatMatch) {
    return flatMatch.label;
  }

  for (const group of groups) {
    const groupMatch = group.options.find((option) => option.value === value);

    if (groupMatch) {
      return groupMatch.label;
    }
  }

  return value;
}

export function selectDisabledTriggerLabel(label: string, displayLabel: string): string {
  const normalizedLabel = label.trim() || 'Select value';
  const normalizedDisplay = displayLabel.trim();

  return normalizedDisplay ? normalizedLabel + ': ' + normalizedDisplay : normalizedLabel;
}

export function selectPreviewDescription(description: string): string {
  return description.trim() || DEFAULT_SELECT_PREVIEW_DESCRIPTION;
}

export function selectPreviewAllowsFocus(inputModality: string | null): boolean {
  return inputModality !== 'touch';
}

export function selectPreviewFooterLabel(
  previewValue: string | null,
  currentValue: string,
  options: SelectMetaOption[] = [],
  groups: SelectMetaOptionGroup[] = [],
): string {
  if (previewValue === null) {
    return 'Move to preview · Enter/Space applies · Esc restores';
  }

  const previewLabel = selectDisplayLabel(previewValue, options, groups);

  if (previewValue === currentValue) {
    return previewLabel + ' applied · Move to preview';
  }

  return 'Previewing ' + previewLabel + ' · Enter/Space applies · Esc restores';
}

export function selectPreviewAnnouncement(
  previewValue: string | null,
  currentValue: string,
  options: SelectMetaOption[] = [],
  groups: SelectMetaOptionGroup[] = [],
): string {
  if (previewValue === null) {
    return '';
  }

  const previewLabel = selectDisplayLabel(previewValue, options, groups);

  if (previewValue === currentValue) {
    return (
      previewLabel +
      ' is currently applied. Move to another option to preview it.'
    );
  }

  return (
    'Previewing ' +
    previewLabel +
    '. Enter or Space applies. Esc restores.'
  );
}
