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

/** How near a dragged thumb must come to a mark for the mark to catch it, in px of travel. */
export const SLIDER_CATCH_PX = 2.5;

/**
 * The mark that catches a thumb at `position`, if any. A mark at either end never does: the end already stops the
 * thumb. `freed` is the mark the thumb last left; it cannot catch again until the thumb has been out of its reach.
 */
export function sliderCatch(position: number, marks: readonly number[], freed: number | null, travel: number, min: number, max: number): number | null {
  if (max <= min || !(travel > 0)) return null;
  const reach = sliderCatchReach(travel, min, max);
  return marks.find((mark) => mark !== freed && mark > min && mark < max && Math.abs(position - mark) <= reach) ?? null;
}

export function sliderCatchReach(travel: number, min: number, max: number): number {
  return (SLIDER_CATCH_PX / travel) * (max - min);
}

/** The track position that puts a dot of width `dot` with its centre `x` px from the track's left edge. */
export function sliderPressPosition(x: number, width: number, dot: number, min: number, max: number): number {
  const travel = width - dot;
  if (!(travel > 0)) return min;
  return min + Math.min(1, Math.max(0, (x - dot / 2) / travel)) * (max - min);
}

/** A held thumb: where the pointer and the thumb were when it was picked up, or when Shift last changed. */
export interface SliderGrab {
  pointer: number;
  value: number;
  fine: boolean;
}

/**
 * Where a held thumb belongs for a pointer at `pointer` px: the spot it was picked up by stays under the pointer.
 * `travel` is the px the thumb covers from `min` to `max`, which is less than the track by the thumb's own width.
 */
export function sliderGrabValue(grab: SliderGrab, pointer: number, travel: number, min: number, max: number): number {
  if (!(travel > 0)) return grab.value;
  const moved = ((pointer - grab.pointer) / travel) * (max - min) * (grab.fine ? 0.25 : 1);
  return Math.min(max, Math.max(min, grab.value + moved));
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

/** Up to ten, a length moves in tenths, each this many track units wide: a pixel of its own on a 176px track. */
const LENGTH_TENTH = 6;
const LENGTH_FINE_TO = 10;

/** Where a length's tenths end on its track; the whole track is even where the range is so short that each has its pixel. */
const lengthFineEnd = (min: number, max: number): number | null => (
  (max - min) * 10 * LENGTH_TENTH > SLIDER_EASED_TRACK ? (LENGTH_FINE_TO - min) * 10 * LENGTH_TENTH : null);

/** Where a length in pixels sits on its track: tenth by tenth up to ten, from there by equal ratio up to `max`. `min` is below ten. */
export function sliderLengthPosition(value: number, min: number, max: number): number {
  const fine = lengthFineEnd(min, max);
  const position = fine === null ? (sliderFillPercent(value, min, max) / 100) * SLIDER_EASED_TRACK
    : value <= LENGTH_FINE_TO ? (value - min) * 10 * LENGTH_TENTH
      : fine + ((SLIDER_EASED_TRACK - fine) * Math.log(value / LENGTH_FINE_TO)) / Math.log(max / LENGTH_FINE_TO);

  return Math.round(Math.min(SLIDER_EASED_TRACK, Math.max(0, position)));
}

/** The length at a track position, in tenths up to ten and whole above it; the inverse of `sliderLengthPosition`. */
export function sliderLengthValue(position: number, min: number, max: number): number {
  const fine = lengthFineEnd(min, max);
  const value = fine === null ? min + ((max - min) * position) / SLIDER_EASED_TRACK
    : position <= fine ? min + position / (10 * LENGTH_TENTH)
      : LENGTH_FINE_TO * (max / LENGTH_FINE_TO) ** ((position - fine) / (SLIDER_EASED_TRACK - fine));

  return Math.min(max, Math.max(min, value < LENGTH_FINE_TO ? Math.round(value * 10) / 10 : Math.round(value)));
}
