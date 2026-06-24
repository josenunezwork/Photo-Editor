export function sliderFillPercent(value: number, min: number, max: number): number {
  if (max <= min) {
    return 0;
  }

  const percent = ((value - min) / (max - min)) * 100;

  return Math.min(100, Math.max(0, percent));
}

export function sliderValueText(value: number, suffix = ''): string {
  const rounded = Number.isInteger(value) ? value.toString() : (Math.round(value * 100) / 100).toString();

  return rounded + suffix;
}

export function sliderDisabledLabel(label: string, ariaLabel: string | undefined, valueText: string): string {
  const normalizedLabel = ariaLabel?.trim() || label.trim() || 'Slider';
  const normalizedValue = valueText.trim();

  return normalizedValue ? normalizedLabel + ': ' + normalizedValue : normalizedLabel;
}
