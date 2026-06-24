export type NumberInputValue = string | number | readonly string[] | undefined;

export function numberInputDisplayValue(value: NumberInputValue, placeholder?: string): string {
  if (Array.isArray(value)) {
    return value.join(', ');
  }

  if (value === undefined || value === '') {
    return placeholder ?? '';
  }

  return value.toString();
}

export function numberInputDisabledLabel(label: string, ariaLabel: unknown, displayValue: string): string {
  const normalizedLabel = typeof ariaLabel === 'string' && ariaLabel.trim()
    ? ariaLabel.trim()
    : label.trim() || 'Number input';
  const normalizedDisplay = displayValue.trim();

  return normalizedDisplay ? normalizedLabel + ': ' + normalizedDisplay : normalizedLabel;
}
