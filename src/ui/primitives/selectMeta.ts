export interface SelectMetaOption {
  label: string;
  value: string;
}

export interface SelectMetaOptionGroup {
  label: string;
  options: SelectMetaOption[];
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
