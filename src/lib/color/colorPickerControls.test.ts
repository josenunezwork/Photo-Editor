import { describe, expect, it } from 'vitest';

import {
  hueControlMeta,
  hueFromUnit,
  hueToUnit,
  saturationValueControlMeta,
  saturationValueFromUnit,
  saturationValueToUnit,
  unitFromOffset,
} from './colorPickerControls';

describe('color picker control geometry', () => {
  it('maps hue scrubber positions to a bounded hue range', () => {
    expect(hueFromUnit(0)).toBe(0);
    expect(hueFromUnit(0.5)).toBe(180);
    expect(hueFromUnit(1)).toBe(359);
    expect(hueFromUnit(-0.5)).toBe(0);
    expect(hueFromUnit(2)).toBe(359);
  });

  it('normalizes hue values into scrubber positions', () => {
    expect(hueToUnit(0)).toBe(0);
    expect(hueToUnit(180)).toBeCloseTo(180 / 359);
    expect(hueToUnit(359)).toBe(1);
    expect(hueToUnit(360)).toBe(0);
    expect(hueToUnit(-60)).toBeCloseTo(300 / 359);
    expect(hueToUnit(Number.NaN)).toBe(0);
  });

  it('maps saturation and value between panel coordinates and HSV channels', () => {
    expect(saturationValueFromUnit(0.25, 0.75)).toEqual({ s: 0.25, v: 0.25 });
    expect(saturationValueFromUnit(-1, 2)).toEqual({ s: 0, v: 0 });
    expect(saturationValueToUnit(0.8, 0.35)).toEqual({ x: 0.8, y: 0.65 });
    expect(saturationValueToUnit(2, -1)).toEqual({ x: 1, y: 1 });
  });

  it('converts pointer offsets to clamped unit positions', () => {
    expect(unitFromOffset(25, 100)).toBe(0.25);
    expect(unitFromOffset(-10, 100)).toBe(0);
    expect(unitFromOffset(150, 100)).toBe(1);
    expect(unitFromOffset(10, 0)).toBe(0);
    expect(unitFromOffset(Number.NaN, 100)).toBe(0);
  });

  it('builds saturation/value control copy with bounded percentages', () => {
    expect(saturationValueControlMeta(42.4, 87.6)).toEqual({
      ariaLabel: 'Set saturation and value. Saturation 42 percent, value 88 percent',
      tooltip: 'Saturation 42% / value 88% - drag or use arrow keys (Shift for larger steps)',
    });
    expect(saturationValueControlMeta(-10, Number.NaN)).toEqual({
      ariaLabel: 'Set saturation and value. Saturation 0 percent, value 0 percent',
      tooltip: 'Saturation 0% / value 0% - drag or use arrow keys (Shift for larger steps)',
    });
  });

  it('builds hue control copy with normalized degrees', () => {
    expect(hueControlMeta(181.6)).toEqual({
      ariaLabel: 'Set hue. Hue 182 degrees',
      tooltip: 'Hue 182 degrees - drag or use arrow keys (Shift for larger steps)',
    });
    expect(hueControlMeta(-1)).toEqual({
      ariaLabel: 'Set hue. Hue 359 degrees',
      tooltip: 'Hue 359 degrees - drag or use arrow keys (Shift for larger steps)',
    });
    expect(hueControlMeta(Number.NaN)).toEqual({
      ariaLabel: 'Set hue. Hue 0 degrees',
      tooltip: 'Hue 0 degrees - drag or use arrow keys (Shift for larger steps)',
    });
  });
});
