/** Shift steps a dial by this much, and a dial lands on a right angle (or its default) this close to it. */
export const DIAL_SHIFT_DEGREES = 15;
const CATCH_DEGREES = 3;

const mod360 = (degrees: number): number => ((degrees % 360) + 360) % 360;
/** The short way from one direction to another, -180 to 180. */
export const shortTurn = (from: number, to: number): number => mod360(to - from + 180) - 180;
const clean = (value: number): number => { const rounded = Number(value.toFixed(6)); return rounded === 0 ? 0 : rounded; };

/** A range of a whole turn or more wraps around; anything less is an arc the needle may not leave. */
export function isFullCircle(min: number, max: number): boolean {
  return max - min >= 360 - 1e-6;
}

export interface DialReading { value: number; /** It landed on a right angle or the default by itself. */ caught: boolean }

/** The value a direction (in the dial's own degrees) stands for. Shift steps by 15 degrees; Alt lets go and is ten times finer. */
export function dialReading(direction: number, range: { min: number; max: number; step: number; defaultValue?: number }, modifiers: { shift?: boolean; alt?: boolean } = {}): DialReading {
  const { min, max, defaultValue } = range;
  const grid = range.step > 0 ? range.step : 1;
  const wraps = isFullCircle(min, max);
  let raw = min + mod360(direction - min);
  // Past the end of an arc, the nearer end holds.
  if (raw > max) raw = raw - max <= min + 360 - raw ? max : min;
  let caught = false;
  let value: number;
  if (modifiers.shift) value = Math.round(raw / DIAL_SHIFT_DEGREES) * DIAL_SHIFT_DEGREES;
  else {
    const unit = modifiers.alt ? grid / 10 : grid;
    value = min + Math.round((raw - min) / unit) * unit;
    if (!modifiers.alt) {
      const stop = [defaultValue, Math.round(raw / 90) * 90].find(at => at !== undefined && Math.abs(shortTurn(at, raw)) <= CATCH_DEGREES);
      if (stop !== undefined) { value = stop; caught = true; }
    }
  }
  if (wraps) {
    if (value > max) value -= 360;
    if (value < min) value += 360;
  }
  return { value: clean(Math.min(max, Math.max(min, value))), caught };
}
