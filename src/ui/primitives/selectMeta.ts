export interface SelectMetaOption {
  label: string;
  value: string;
  /** Hover text for a label that may be shortened on screen: the full name. */
  title?: string;
  /** Accessible name when it should differ from `label` (for example an ordinal plus the full name). */
  ariaLabel?: string;
}

export interface SelectMetaOptionGroup {
  label: string;
  options: SelectMetaOption[];
}

export const DEFAULT_SELECT_PREVIEW_DESCRIPTION =
  'Move through options to preview. Press Enter or Space to apply, or Escape to restore.';

/** The chosen option's label, or undefined when no option has `value` (Radix then shows nothing). */
export function selectOptionLabel(
  value: string,
  options: SelectMetaOption[] = [],
  groups: SelectMetaOptionGroup[] = [],
): string | undefined {
  return (options.find((option) => option.value === value)
    ?? groups.flatMap((group) => group.options).find((option) => option.value === value))?.label;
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
    '. Press Enter or Space to apply, or Escape to restore.'
  );
}
