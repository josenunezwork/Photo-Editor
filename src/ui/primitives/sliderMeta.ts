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

/** Centre-zero fill: from `origin` to `value`, in percent of the track's span. */
export function sliderOriginFill(value: number, origin: number, min: number, max: number): { left: number; width: number } {
  const at = sliderFillPercent(value, min, max);
  const zero = sliderFillPercent(origin, min, max);

  return { left: Math.min(at, zero), width: Math.abs(at - zero) };
}

/** The detent: a dragged value within 1% of the track's span from `origin` lands on it. */
export function sliderDetent(value: number, origin: number | undefined, min: number, max: number): number {
  if (origin === undefined || max <= min) return value;
  return Math.abs(value - origin) <= (max - min) * 0.01 ? origin : value;
}

/** One step of a pointer drag: the pointer's travel in value units, a quarter of it when fine, kept on the track. */
export function sliderFineDragValue(current: number, rawDelta: number, fine: boolean, min: number, max: number): number {
  return Math.min(max, Math.max(min, current + rawDelta * (fine ? 0.25 : 1)));
}

/** Track units of an eased slider: fine enough that every pixel of a full-width track is its own position. */
export const SLIDER_EASED_TRACK = 1000;

/** Where a value sits on an eased track (square root: the low end gets most of the room). */
export function sliderEasedPosition(value: number, min: number, max: number): number {
  return Math.round(Math.sqrt(sliderFillPercent(value, min, max) / 100) * SLIDER_EASED_TRACK);
}

/** The value at an eased track position; the inverse of `sliderEasedPosition`. */
export function sliderEasedValue(position: number, min: number, max: number): number {
  const fraction = Math.min(1, Math.max(0, position / SLIDER_EASED_TRACK));

  return min + (max - min) * fraction * fraction;
}
