import { clamp01 } from './color';

export interface SaturationValuePoint {
  s: number;
  v: number;
}

export interface UnitPoint {
  x: number;
  y: number;
}

export interface ColorPickerControlMeta {
  ariaLabel: string;
  tooltip: string;
}

const MAX_HUE = 359;

function boundedPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(100, Math.max(0, Math.round(value)));
}

function normalizedHueDegrees(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  const rounded = Math.round(value);
  return ((rounded % 360) + 360) % 360;
}

export function hueFromUnit(unit: number): number {
  return Math.round(clamp01(unit) * MAX_HUE);
}

export function hueToUnit(hue: number): number {
  if (!Number.isFinite(hue)) {
    return 0;
  }

  return clamp01((((hue % 360) + 360) % 360) / MAX_HUE);
}

export function saturationValueFromUnit(x: number, y: number): SaturationValuePoint {
  return {
    s: clamp01(x),
    v: 1 - clamp01(y),
  };
}

export function saturationValueToUnit(saturation: number, value: number): UnitPoint {
  return {
    x: clamp01(saturation),
    y: 1 - clamp01(value),
  };
}

export function unitFromOffset(offset: number, size: number): number {
  if (!Number.isFinite(offset) || !Number.isFinite(size) || size <= 0) {
    return 0;
  }

  return clamp01(offset / size);
}

export function saturationValueControlMeta(saturationPercent: number, valuePercent: number): ColorPickerControlMeta {
  const saturation = boundedPercent(saturationPercent);
  const value = boundedPercent(valuePercent);

  return {
    ariaLabel: 'Set saturation and value. Saturation ' + saturation.toString() + ' percent, value ' + value.toString() + ' percent',
    tooltip: 'Saturation ' + saturation.toString() + '% / value ' + value.toString() + '% - drag or use arrow keys (Shift for larger steps)',
  };
}

export function hueControlMeta(hueDegrees: number): ColorPickerControlMeta {
  const hue = normalizedHueDegrees(hueDegrees);

  return {
    ariaLabel: 'Set hue. Hue ' + hue.toString() + ' degrees',
    tooltip: 'Hue ' + hue.toString() + ' degrees - drag or use arrow keys (Shift for larger steps)',
  };
}
